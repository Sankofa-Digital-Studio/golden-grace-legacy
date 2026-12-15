export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(404).json({
    error: 'Not Found',
    code: 'API_ROUTE_NOT_FOUND',
    path: req?.url || '/api',
  });
}
