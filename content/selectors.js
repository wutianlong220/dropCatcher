// 所有 DOM 选择器集中管理，便于谷歌改版时维护

export const SEARCH_BOX_SELECTORS = [
  'textarea[name="q"]',
  'input[name="q"]',
];

export const SUGGESTION_OPTION_SELECTOR = '[role="option"]';

export const RELATED_SELECTORS = [
  'div[data-hveid] a[href*="/search"]',
  'div[role="heading"] + div a',
];

export const PAA_SELECTORS = [
  'div[data-hveid][data-q]',
  'div.related-question-pair',
  'div[jsname="Cpkphb"]',
];

export const CAPTCHA_SELECTORS = [
  'iframe[src*="recaptcha"]',
  '#captcha-form',
  '[data-captcha]',
];

export const SEARCH_RESULTS_INDICATOR = '#search';