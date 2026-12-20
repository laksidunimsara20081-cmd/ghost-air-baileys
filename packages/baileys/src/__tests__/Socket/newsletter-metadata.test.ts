import { jest } from '@jest/globals'
import type { SocketConfig } from '../../Types'
import type { BinaryNode } from '../../WABinary'

const query = jest.fn<(node: BinaryNode) => Promise<BinaryNode>>()

jest.unstable_mockModule('../../Socket/groups', () => ({
	makeGroupsSocket: () => ({ query, generateMessageTag: () => 'tag-1' })
}))

const { makeNewsletterSocket } = await import('../../Socket/newsletter')

const mexReply = (data: unknown): BinaryNode => ({
	tag: 'iq',
	attrs: { type: 'result' },
	content: [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify({ data })) }]
})

// Raw XWA2Newsletter shape returned by WAWebMexFetchNewsletterJobQuery
const rawNewsletterMetadata = {
	id: '120363000000000000@newsletter',
	state: { type: 'ACTIVE' },
	thread_metadata: {
		creation_time: '1700000000',
		description: { id: '1', text: 'Channel description', update_time: '1700000000' },
		handle: null,
		invite: 'AbCdEf',
		name: { id: '2', text: 'Test Channel', update_time: '1700000000' },
		picture: null,
		preview: { direct_path: '/v/preview.jpg', id: '3', type: 'PREVIEW' },
		settings: { reaction_codes: { value: 'ALL' } },
		subscribers_count: '42',
		verification: 'UNVERIFIED'
	},
	viewer_metadata: null
}

describe('newsletterMetadata', () => {
	const sock = makeNewsletterSocket({} as SocketConfig)

	beforeEach(() => query.mockReset())

	it('exposes typed optional XWA2Newsletter fields returned by the server', async () => {
		query.mockResolvedValueOnce(mexReply({ xwa2_newsletter: rawNewsletterMetadata }))

		const meta = await sock.newsletterMetadata('jid', '120363000000000000@newsletter')

		expect(meta?.id).toBe('120363000000000000@newsletter')
		expect(meta?.state?.type).toBe('ACTIVE')
		expect(meta?.viewer_metadata).toBeNull()
		expect(meta?.thread_metadata?.handle).toBeNull()
		expect(meta?.thread_metadata?.invite).toBe('AbCdEf')
		expect(meta?.thread_metadata?.picture).toBeNull()
		expect(meta?.thread_metadata?.preview).toEqual({ direct_path: '/v/preview.jpg', id: '3', type: 'PREVIEW' })
		expect(meta?.thread_metadata?.subscribers_count).toBe('42')
		expect(meta?.thread_metadata?.verification).toBe('UNVERIFIED')
		expect(meta?.thread_metadata?.settings?.reaction_codes?.value).toBe('ALL')
	})

	it('exposes typed viewer_metadata when present', async () => {
		query.mockResolvedValueOnce(
			mexReply({
				xwa2_newsletter: {
					...rawNewsletterMetadata,
					viewer_metadata: { mute: 'OFF', role: 'SUBSCRIBER' }
				}
			})
		)

		const meta = await sock.newsletterMetadata('invite', 'AbCdEf')

		expect(meta?.viewer_metadata?.mute).toBe('OFF')
		expect(meta?.viewer_metadata?.role).toBe('SUBSCRIBER')
		expect(meta?.name).toBe('Test Channel')
		expect(meta?.subscribers).toBe(42)
	})

	it('parses binary-prefixed JSON WMex responses from Android companions', async () => {
		const prefix = Buffer.from([0x04, 0x10])
		const json = Buffer.from(JSON.stringify({ data: { xwa2_newsletter: rawNewsletterMetadata } }))
		query.mockResolvedValueOnce({
			tag: 'iq',
			attrs: { type: 'result' },
			content: [{ tag: 'result', attrs: {}, content: Buffer.concat([prefix, json]) }]
		})

		const meta = await sock.newsletterMetadata('jid', '120363000000000000@newsletter')
		expect(meta?.id).toBe('120363000000000000@newsletter')
		expect(meta?.name).toBe('Test Channel')
		expect(meta?.thread_metadata?.invite).toBe('AbCdEf')
	})

	it('parses pure binary WMex newsletter responses containing @newsletter', async () => {
		const rawBinary = Buffer.from('\u0004\u00ff120363400000000000@newsletter\u0001ACTIVE\u00011729270365My Channel')
		query.mockResolvedValueOnce({
			tag: 'iq',
			attrs: { type: 'result' },
			content: [{ tag: 'result', attrs: {}, content: rawBinary }]
		})

		const meta = await sock.newsletterMetadata('jid', '120363400000000000')
		expect(meta?.id).toBe('120363400000000000@newsletter')
		expect(meta?.name).toBe('My Channel')
		expect(meta?.creation_time).toBe(1729270365)
		expect(meta?.state?.type).toBe('ACTIVE')
		expect(query).toHaveBeenCalledTimes(1)
	})

	it('extracts the bare invite code from a full WhatsApp channel URL', async () => {
		query.mockResolvedValueOnce(mexReply({ xwa2_newsletter: rawNewsletterMetadata }))

		await sock.newsletterMetadata('invite', 'https://whatsapp.com/channel/AbCdEf/')

		const sentNode = query.mock.calls[0]?.[0]
		const queryChild = Array.isArray(sentNode?.content) ? sentNode.content[0] : undefined
		const payload = JSON.parse(Buffer.from(queryChild?.content as Uint8Array).toString('utf-8'))
		expect(payload.variables.input).toEqual({ key: 'AbCdEf', type: 'INVITE' })
	})
})
