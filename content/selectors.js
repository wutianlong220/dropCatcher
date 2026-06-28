// 所有 DOM 选择器集中管理，便于谷歌改版时维护
// 注：Chrome MV3 content_scripts 不支持 ES module（无 type: "module" 选项），
// 用 globalThis 在同一 isolated world 内共享。

globalThis.DC_SELECTORS = {
  SEARCH_BOX_SELECTORS: [
    'textarea[name="q"]',
    'input[name="q"]',
  ],

  SUGGESTION_OPTION_SELECTOR: '[role="option"]',

  RELATED_SELECTORS: [
    'div[data-hveid] a[href*="/search"]',
    'div[role="heading"] + div a',
  ],

  PAA_SELECTORS: [
    'div[data-hveid][data-q]',
    'div.related-question-pair',
    'div[jsname="Cpkphb"]',
  ],

  CAPTCHA_SELECTORS: [
    'iframe[src*="recaptcha"]',
    '#captcha-form',
    '[data-captcha]',
  ],

  SEARCH_RESULTS_INDICATOR: '#search',
};