const path = require('node:path');
const nodeExternals = require('webpack-node-externals');

module.exports = () => ({
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.json'],
    alias: {
      '@spareparts/domains/inventory': path.resolve(
        __dirname,
        '../../domains/inventory/src/index.ts',
      ),
      '@spareparts/domains/payments': path.resolve(
        __dirname,
        '../../domains/payments/src/index.ts',
      ),
      '@spareparts/domains/fulfillment': path.resolve(
        __dirname,
        '../../domains/fulfillment/src/index.ts',
      ),
      '@spareparts/domains/search': path.resolve(__dirname, '../../domains/search/src/index.ts'),
    },
  },
  externals: [
    nodeExternals({
      modulesDir: path.resolve(__dirname, '../../node_modules'),
      allowlist: [/^jose(?:\/|$)/],
    }),
  ],
});
