const globals = require('globals');

module.exports = [
  {
    files: ['admin/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: globals.browser
    },
    rules: {
      'no-undef': 'error'
    }
  },
  {
    files: ['admin/location-geocoder.js'],
    languageOptions: {
      globals: { module: 'readonly' }
    }
  }
];
