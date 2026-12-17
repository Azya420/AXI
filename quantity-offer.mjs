import { PRICE_BRACKETS, PROJECT_TIERS, getProjectTier, getPrice, formatPrice } from './pricing.mjs?v=20261217-tiers';

const minimum = new Map(PROJECT_TIERS.map(tier => [
  tier, Math.min(...PRICE_BRACKETS.map(bracket => getPrice(bracket.min, tier).amount))
]));

export function initQuantityOffer(doc) {
  const byId = id => doc.getElementById(id);
  for (const [tier, name] of [[2, 'pair'], [3, 'bulk'], [5, 'five'], [10, 'ten']]) {
    byId('promo-' + name + '-price').textContent = formatPrice(minimum.get(tier));
  }
  byId('journey-min-price').textContent = formatPrice(minimum.get(10));

  return function updateProgress(sizes) {
    const level = getProjectTier(sizes.length);
    const index = PROJECT_TIERS.indexOf(level);
    const next = PROJECT_TIERS[index + 1];
    const fraction = next ? (sizes.length - level) / (next - level) : 0;
    byId('discount-progress-fill').style.width = (index + fraction) / (PROJECT_TIERS.length - 1) * 100 + '%';
    byId('discount-progress').dataset.level = String(level);
    for (const tier of PROJECT_TIERS) {
      const amounts = sizes.map(size => getPrice(size, tier)?.amount).filter(Number.isInteger);
      const varies = amounts.length !== sizes.length || new Set(amounts).size > 1;
      const price = amounts.length ? Math.min(...amounts) : minimum.get(tier);
      const label = byId('discount-step-price-' + tier);
      label.textContent = (varies ? 'od ' : '') + formatPrice(price);
      label.parentElement.classList.toggle('active', tier <= level);
      byId('discount-step-' + tier).classList.toggle('active', tier <= level);
    }
  };
}
