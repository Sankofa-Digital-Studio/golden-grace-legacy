export default function handler(req, res) {
  const rawPath = req?.headers?.['x-vercel-original-path'] || req?.url || '/api';
  const path = Array.isArray(rawPath) ? rawPath[0] : String(rawPath);

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(404).json({
    error: 'Not Found',
    code: 'API_ROUTE_NOT_FOUND',
    path,
  });
}
