'use strict';
/**
 * GET /api/health -> { ok: true }
 * No authentication. Used by deployment checks / uptime monitors.
 */
const http = require('../lib/http');

module.exports = async (req, res) => {
  if (http.handleOptions(req, res)) return;
  http.sendJson(res, 200, { ok: true });
};
