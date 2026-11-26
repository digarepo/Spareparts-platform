const path = require('node:path');
const nodeExternals = require('webpack-node-externals');

module.exports = () => ({
  externals: [
    nodeExternals({
      modulesDir: path.resolve(__dirname, '../../node_modules'),
      allowlist: [/^jose(?:\/|$)/],
    }),
  ],
});
