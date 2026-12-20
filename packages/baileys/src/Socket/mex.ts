import { Boom } from '@hapi/boom'
import type { BinaryNode } from '../WABinary'
import { getBinaryNodeChild, S_WHATSAPP_NET } from '../WABinary'

const wMexQuery = (
	variables: Record<string, unknown>,
	queryId: string,
	query: (node: BinaryNode) => Promise<BinaryNode>,
	generateMessageTag: () => string
) => {
	return query({
		tag: 'iq',
		attrs: {
			id: generateMessageTag(),
			type: 'get',
			to: S_WHATSAPP_NET,
			xmlns: 'w:mex'
		},
		content: [
			{
				tag: 'query',
				attrs: { query_id: queryId },
				content: Buffer.from(JSON.stringify({ variables }), 'utf-8')
			}
		]
	})
}

export const executeWMexQuery = async <T>(
	variables: Record<string, unknown>,
	queryId: string,
	dataPath: string,
	query: (node: BinaryNode) => Promise<BinaryNode>,
	generateMessageTag: () => string
): Promise<T> => {
	const result = await wMexQuery(variables, queryId, query, generateMessageTag)
	const child = getBinaryNodeChild(result, 'result')
	if (child?.content) {
		const raw =
			typeof child.content === 'string'
				? child.content
				: child.content instanceof Uint8Array
					? Buffer.from(child.content).toString('utf-8')
					: ''
		if (!raw) {
			throw new Boom('WMex response has unexpected non-buffer content', { statusCode: 400, data: result })
		}

		let data:
			| {
					errors?: Array<{ message?: string; extensions?: { error_code?: number } }>
					data?: Record<string, unknown>
			  }
			| undefined
		try {
			data = JSON.parse(raw)
		} catch {
			// On Android companions (e.g. Browsers.androidPhone / androidBusiness),
			// WhatsApp sometimes prefixes the JSON payload with binary bytes (e.g. \x04 + JID bytes).
			const braceIdx = raw.indexOf('{')
			if (braceIdx > 0) {
				try {
					data = JSON.parse(raw.slice(braceIdx))
				} catch {
					// Fall through to binary newsletter handling below.
				}
			}

			if (!data) {
				// Pure binary newsletter response (seen on Android companions):
				// contains the @newsletter JID and metadata rather than JSON.
				if (raw.includes('@newsletter')) {
					return raw as T
				}

				throw new Boom(`WMex response is not JSON (first 120 chars): ${JSON.stringify(raw.slice(0, 120))}`, {
					statusCode: 400,
					data: result
				})
			}
		}

		if (data?.errors && data.errors.length > 0) {
			const errorMessages = data.errors.map(err => err.message || 'Unknown error').join(', ')
			const firstError = data.errors[0]
			const errorCode = firstError?.extensions?.error_code || 400
			throw new Boom(`GraphQL server error: ${errorMessages}`, { statusCode: errorCode, data: firstError })
		}

		const response = dataPath ? data?.data?.[dataPath] : data?.data
		if (typeof response !== 'undefined') {
			return response as T
		}
	}

	const action = (dataPath || '').startsWith('xwa2_')
		? dataPath.substring(5).replace(/_/g, ' ')
		: dataPath?.replace(/_/g, ' ')
	throw new Boom(`Failed to ${action}, unexpected response structure.`, { statusCode: 400, data: result })
}
