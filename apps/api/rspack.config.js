const path = require('node:path');
const nodeExternals = require('webpack-node-externals');

module.exports = () => ({
  resolve: {
    alias: {
      '@spareparts/domains/payments': path.resolve(
        __dirname,
        '../../domains/payments/src/index.ts',
      ),
    },
  },
  externals: [
    nodeExternals({
      modulesDir: path.resolve(__dirname, '../../node_modules'),
      allowlist: [/^jose(?:\/|$)/],
    }),
  ],
});
