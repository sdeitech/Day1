// Dev-only proxy: requests to http://localhost:8081/api/... are forwarded to the
// ADK backend on port 8000. The browser then talks to a single origin, which
// avoids CORS and works in browsers that block calls to another local port.
const { getDefaultConfig } = require('expo/metro-config');
const http = require('http');

const BACKEND = { host: '127.0.0.1', port: 8000 };
const config = getDefaultConfig(__dirname);
const previous = config.server.enhanceMiddleware;

config.server.enhanceMiddleware = (middleware, server) => {
  const base = previous ? previous(middleware, server) : middleware;
  return (req, res, next) => {
    if (!req.url.startsWith('/api/')) return base(req, res, next);
    const headers = { ...req.headers, host: `${BACKEND.host}:${BACKEND.port}` };
    delete headers.origin;
    delete headers.referer;
    const proxyReq = http.request(
      { ...BACKEND, path: req.url.slice('/api'.length), method: req.method, headers },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on('error', (e) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(`Agent backend not reachable on port ${BACKEND.port}: ${e.message}`);
    });
    req.pipe(proxyReq);
  };
};

module.exports = config;
