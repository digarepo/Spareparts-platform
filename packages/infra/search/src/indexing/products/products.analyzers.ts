export const PRODUCT_INDEX_ANALYZERS = Object.freeze({
  analysis: {
    analyzer: {
      catalog_text: {
        type: 'custom',
        tokenizer: 'standard',
        filter: ['lowercase', 'asciifolding'],
      },
    },
  },
});
