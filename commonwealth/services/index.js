'use strict';

module.exports = {
  ...require('./channels'),
  ...require('./mail'),
  ...require('./git_exchange')
};
