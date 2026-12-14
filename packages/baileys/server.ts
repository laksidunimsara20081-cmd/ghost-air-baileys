import http from 'node:http'
import { DEFAULT_CONNECTION_CONFIG, fetchLatestBaileysVersion, proto } from './src'
import baileysPkg from './package.json' with { type: 'json' }

const PORT = Number(process.env.PORT) || 3000
const HOST = '0.0.0.0'

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

	if (url.pathname === '/health') {
		res.writeHead(200, { 'Content-Type': 'application/json' })
		res.end(
			JSON.stringify({
				status: 'ok',
				package: baileysPkg.name,
				version: baileysPkg.version,
				waVersion: DEFAULT_CONNECTION_CONFIG.version
			})
		)
		return
	}

	if (url.pathname === '/api/version') {
		try {
			const latest = await fetchLatestBaileysVersion()
			res.writeHead(200, { 'Content-Type': 'application/json' })
			res.end(JSON.stringify(latest))
		} catch (error) {
			res.writeHead(200, { 'Content-Type': 'application/json' })
			res.end(
				JSON.stringify({
					version: DEFAULT_CONNECTION_CONFIG.version,
					isLatest: false,
					fallback: true,
					error: error instanceof Error ? error.message : String(error)
				})
			)
		}
		return
	}

	if (url.pathname === '/' || url.pathname === '/index.html') {
		const protoReady = typeof proto.Message.encode === 'function'
		res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
		res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Baileys (${baileysPkg.version})</title>
</head>
<body style="font-family: system-ui, -apple-system, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 20px; line-height: 1.6;">
  <h1>Baileys v${baileysPkg.version}</h1>
  <p>${baileysPkg.description}</p>
  <ul>
    <li><strong>Default WA Web Version:</strong> ${DEFAULT_CONNECTION_CONFIG.version.join('.')}</li>
    <li><strong>Protobuf Runtime Ready:</strong> ${protoReady ? 'Yes' : 'No'}</li>
    <li><strong>Health Endpoint:</strong> <a href="/health">/health</a></li>
    <li><strong>Version Lookup Endpoint:</strong> <a href="/api/version">/api/version</a></li>
  </ul>
  <p>Run the interactive WhatsApp socket example in a terminal with <code>npm run example</code>.</p>
</body>
</html>`)
		return
	}

	res.writeHead(404, { 'Content-Type': 'application/json' })
	res.end(JSON.stringify({ error: 'Not Found' }))
})

server.listen(PORT, HOST, () => {
	console.log(`Baileys server listening on http://${HOST}:${PORT}`)
})
