/**
 * CTF Wiki 公共脚本
 * 在每个模块 .html 内运行（即 iframe 内部）。
 * 职责：
 *   1. 向父窗口报告 iframe 内容高度（用于自适应）
 *   2. 接收父窗口的滚动指令并平滑滚动到指定 anchor
 *   3. 模块单独打开时（非 iframe），处理 hash 跳转与目录展开
 */
(function () {
  'use strict';

  // === 自定义平滑滚动（300ms easeInOutQuad，替代浏览器原生平滑滚动）===
  var DURATION = 300;
  var SCROLL_MARGIN_TOP = 16;

  function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
  }

  function smoothScrollTo(targetY) {
    var startY = window.pageYOffset;
    var distance = targetY - startY;
    if (distance === 0) return;
    var startTime = null;
    function step(now) {
      if (startTime === null) startTime = now;
      var progress = Math.min((now - startTime) / DURATION, 1);
      window.scrollTo(0, startY + distance * easeInOutQuad(progress));
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function scrollToElement(id) {
    var target = document.getElementById(id);
    if (!target) return false;
    var rect = target.getBoundingClientRect();
    // rect.top 是相对当前视口的 y；window.pageYOffset 是已滚动距离
    var targetY = rect.top + window.pageYOffset - SCROLL_MARGIN_TOP;
    if (targetY < 0) targetY = 0;

    if (isInIframe()) {
      // iframe 高度自适应后，内部 scrollHeight === clientHeight，
      // window.scrollTo 在 iframe 内是 no-op。改为通知父窗口滚动外页。
      // 计算目标相对 iframe 视口顶部的 y（不加 pageYOffset，因为 iframe 内 pageYOffset 永远 0）
      var yInIframeViewport = rect.top - SCROLL_MARGIN_TOP;
      parent.postMessage(
        { type: 'ctfwiki:scrollToOuter', anchor: id, y: yInIframeViewport },
        '*'
      );
    } else {
      // 模块单独打开时，直接平滑滚动本页
      smoothScrollTo(targetY);
    }
    return true;
  }

  // === iframe 内：向父窗口报告高度 ===
  function isInIframe() {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }

  function reportHeight() {
    if (!isInIframe()) return;
    // 只用 body 的内容尺寸：documentElement.clientHeight/scrollHeight 等于
    // 父页设置的 iframe 视口高度，参与取最大值会形成 "+16px 每轮" 的无限增长
    // 反馈循环（父页设高 → iframe resize → 再上报更大值 → 再设更高 …）
    var h = Math.max(
      document.body.scrollHeight,
      document.body.offsetHeight
    );
    h += 16; // 余量：防止舍入让 iframe 内部冒出滚动条
    parent.postMessage(
      { type: 'ctfwiki:height', src: window.location.pathname.split('/').pop(), height: h },
      '*'
    );
  }

  // === 监听父窗口指令 ===
  function setupParentListener() {
    if (!isInIframe()) return;
    window.addEventListener('message', function (e) {
      var data = e.data || {};
      if (data.type === 'ctfwiki:scrollTo') {
        if (data.anchor) {
          scrollToElement(data.anchor);
        } else if (typeof data.y === 'number') {
          smoothScrollTo(data.y);
        }
      } else if (data.type === 'ctfwiki:reportHeight') {
        reportHeight();
      }
    });
  }

  // === 模块单独打开时（非 iframe）：处理 hash 与左侧目录不存在 ===
  function setupStandaloneHash() {
    if (isInIframe()) return;
    // 模块单独打开时，左侧目录不存在；但仍支持 URL hash 跳转
    if (location.hash) {
      var id = location.hash.slice(1);
      // 等 DOM 完全渲染
      setTimeout(function () { scrollToElement(id); }, 50);
    }
    // 兼容模块内的 .toc a[href^="#"] 点击（如果有的话）
    document.querySelectorAll('.toc a[href^="#"]').forEach(function (link) {
      link.addEventListener('click', function (ev) {
        var id = this.getAttribute('href').slice(1);
        if (!id) return;
        if (scrollToElement(id)) {
          ev.preventDefault();
          history.pushState(null, '', '#' + id);
        }
      });
    });
  }

  // === 模块内的左侧目录展开/折叠（如存在）===
  function setupTocToggle() {
    document.querySelectorAll('.toc .toc-group').forEach(function (group) {
      group.addEventListener('click', function () {
        var items = group.nextElementSibling;
        if (items && items.classList.contains('toc-items')) {
          var expanded = items.classList.toggle('show');
          group.classList.toggle('expanded', expanded);
        }
      });
    });
  }

  // === 初始化 ===
  function init() {
    setupTocToggle();
    setupStandaloneHash();
    setupParentListener();

    // 高度报告（DOM ready 后立即 + 图片加载后再次）
    reportHeight();
    window.addEventListener('load', reportHeight);
    // 监听 body 布局尺寸变化：图片加载、字体渲染、表格重排等都会触发
    // （MutationObserver 只能感知 DOM 结构变化，感知不到 img 加载导致的布局变化）
    if (typeof ResizeObserver !== 'undefined') {
      var reportTimer = null;
      var ro = new ResizeObserver(function () {
        // 50ms 防抖：连续图片加载/震荡时合并为一次上报
        if (reportTimer) clearTimeout(reportTimer);
        reportTimer = setTimeout(reportHeight, 50);
      });
      ro.observe(document.body);
    } else if (typeof MutationObserver !== 'undefined') {
      // 降级：老浏览器用 MutationObserver + 手动监听每张图片
      var mo = new MutationObserver(function () { reportHeight(); });
      mo.observe(document.body, { childList: true, subtree: true, attributes: false });
      document.querySelectorAll('img').forEach(function (img) {
        if (!img.complete) img.addEventListener('load', reportHeight);
      });
    }
    // 窗口尺寸变化（响应式布局变化）
    window.addEventListener('resize', reportHeight);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
