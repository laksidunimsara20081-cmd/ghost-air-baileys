import { Boom } from '@hapi/boom'
import type { NewsletterCreateResponse, SocketConfig, WAMediaUpload } from '../Types'
import type { NewsletterMetadata, NewsletterUpdate } from '../Types'
import { QueryIds, XWAPaths } from '../Types'
import { generateMessageIDV2 } from '../Utils/generics'
import { generateProfilePicture } from '../Utils/messages-media'
import { getBinaryNodeChild } from '../WABinary'
import { makeGroupsSocket } from './groups'
import { executeWMexQuery as genericExecuteWMexQuery } from './mex'

const extractNewsletterInviteCode = (value: string): string => {
	const trimmed = value.trim()
	if (!trimmed) {
		throw new Boom('Newsletter invite code or channel URL is required', { statusCode: 400 })
	}

	try {
		const url = new URL(trimmed)
		if (url.hostname === 'whatsapp.com' || url.hostname === 'www.whatsapp.com') {
			const match = url.pathname.match(/^\/channel\/([^/]+)\/?$/)
			if (match?.[1]) {
				return decodeURIComponent(match[1])
			}
		}
	} catch {
		// Bare invite code passes through unchanged.
	}

	return trimmed
}

const normalizeNewsletterJid = (value: string): string => {
	const trimmed = value.trim()
	return /^\d+$/.test(trimmed) ? `${trimmed}@newsletter` : trimmed
}

const parseNewsletterCreateResponse = (response: NewsletterCreateResponse | null): NewsletterMetadata => {
	if (!response?.id) {
		throw new Boom('Failed to create newsletter, the response has no id', { statusCode: 400, data: response })
	}

	// A channel created without a picture comes back with `picture: null`
	// (WAWebMexCreateNewsletterJobMutation selects it as a nullable XWA2Picture).
	const { id, thread_metadata: thread, viewer_metadata: viewer } = response
	return {
		id: id,
		owner: undefined,
		name: thread?.name?.text ?? '',
		creation_time: thread?.creation_time ? parseInt(thread.creation_time, 10) : undefined,
		description: thread?.description?.text,
		invite: thread?.invite,
		subscribers: thread?.subscribers_count ? parseInt(thread.subscribers_count, 10) : undefined,
		verification: thread?.verification,
		picture: thread?.picture
			? {
					id: thread.picture.id,
					directPath: thread.picture.direct_path
				}
			: undefined,
		mute_state: viewer?.mute
	}
}

const parseNewsletterMetadata = (result: unknown): NewsletterMetadata | null => {
	// Binary form returned by WhatsApp on Android companions:
	// e.g. "\u0004...120363...@newsletter...ACTIVE...1729270365ChannelName".
	if (typeof result === 'string') {
		const idMatch = result.match(/(\d+@newsletter)/)
		if (!idMatch?.[1]) {
			return null
		}

		const id = idMatch[1]
		const tailMatch = result.match(/(\d{10})([^\x00-\x1F\x7F\uFFFD]+)$/)
		const creationTime = tailMatch?.[1] ? parseInt(tailMatch[1], 10) : undefined
		const name = tailMatch?.[2] ? tailMatch[2].trim() : undefined
		const stateMatch = result.match(/(ACTIVE|SUSPENDED|GEOSUSPENDED)/)
		return {
			id,
			name: name || 'Unknown',
			...(creationTime !== undefined ? { creation_time: creationTime } : {}),
			...(stateMatch?.[1] ? { state: { type: stateMatch[1] } } : {})
		}
	}

	if (typeof result !== 'object' || result === null) {
		return null
	}

	if ('id' in result && typeof result.id === 'string') {
		const raw = result as NewsletterMetadata
		const thread = (
			result as {
				thread_metadata?: {
					name?: string | { text?: string }
					description?: string | { text?: string } | null
					invite?: string
					creation_time?: string | number
					subscribers_count?: string | number
					verification?: 'VERIFIED' | 'UNVERIFIED'
					picture?: { id?: string; direct_path?: string; type?: string } | null
				}
			}
		).thread_metadata
		if (thread && typeof thread === 'object') {
			const threadName = typeof thread.name === 'string' ? thread.name : thread.name?.text
			const threadDesc = typeof thread.description === 'string' ? thread.description : thread.description?.text
			const creationTime =
				typeof thread.creation_time === 'number'
					? thread.creation_time
					: thread.creation_time
						? parseInt(thread.creation_time, 10)
						: undefined
			const subscribers =
				typeof thread.subscribers_count === 'number'
					? thread.subscribers_count
					: thread.subscribers_count
						? parseInt(thread.subscribers_count, 10)
						: undefined
			return {
				...raw,
				name: raw.name ?? threadName ?? '',
				...(raw.description === undefined && threadDesc !== undefined ? { description: threadDesc } : {}),
				...(raw.invite === undefined && thread.invite !== undefined ? { invite: thread.invite } : {}),
				...(raw.creation_time === undefined && creationTime !== undefined && !Number.isNaN(creationTime)
					? { creation_time: creationTime }
					: {}),
				...(raw.subscribers === undefined && subscribers !== undefined && !Number.isNaN(subscribers)
					? { subscribers }
					: {}),
				...(raw.verification === undefined && thread.verification !== undefined
					? { verification: thread.verification }
					: {}),
				...(raw.picture === undefined && thread.picture
					? { picture: { id: thread.picture.id, directPath: thread.picture.direct_path } }
					: {}),
				...(raw.mute_state === undefined && raw.viewer_metadata?.mute !== undefined
					? { mute_state: raw.viewer_metadata.mute }
					: {})
			}
		}

		return raw
	}

	if ('result' in result && typeof result.result === 'object' && result.result !== null) {
		return parseNewsletterMetadata(result.result)
	}

	return null
}

export const makeNewsletterSocket = (config: SocketConfig) => {
	const sock = makeGroupsSocket(config)
	const { query, generateMessageTag } = sock

	const executeWMexQuery = <T>(variables: Record<string, unknown>, queryId: string, dataPath: string): Promise<T> => {
		return genericExecuteWMexQuery<T>(variables, queryId, dataPath, query, generateMessageTag)
	}

	const newsletterUpdate = async (jid: string, updates: NewsletterUpdate) => {
		const variables = {
			newsletter_id: jid,
			updates: {
				...updates,
				settings: null
			}
		}
		return executeWMexQuery(variables, QueryIds.UPDATE_METADATA, 'xwa2_newsletter_update')
	}

	return {
		...sock,
		newsletterCreate: async (name: string, description?: string): Promise<NewsletterMetadata> => {
			const variables = {
				input: {
					name,
					description: description ?? null
				}
			}
			const rawResponse = await executeWMexQuery<NewsletterCreateResponse | null>(
				variables,
				QueryIds.CREATE,
				XWAPaths.xwa2_newsletter_create
			)
			return parseNewsletterCreateResponse(rawResponse)
		},

		newsletterUpdate,

		newsletterSubscribers: async (jid: string) => {
			return executeWMexQuery<{ subscribers: number }>(
				{ newsletter_id: jid },
				QueryIds.SUBSCRIBERS,
				XWAPaths.xwa2_newsletter_subscribers
			)
		},

		newsletterMetadata: async (type: 'invite' | 'jid', key: string) => {
			const lookupKey = type === 'invite' ? extractNewsletterInviteCode(key) : normalizeNewsletterJid(key)
			const variables = {
				fetch_creation_time: true,
				fetch_full_image: true,
				fetch_viewer_metadata: true,
				input: {
					key: lookupKey,
					type: type.toUpperCase()
				}
			}
			const result = await executeWMexQuery<unknown>(variables, QueryIds.METADATA, XWAPaths.xwa2_newsletter_metadata)
			return parseNewsletterMetadata(result)
		},

		newsletterFollow: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.FOLLOW, XWAPaths.xwa2_newsletter_join_v2)
		},

		newsletterUnfollow: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNFOLLOW, XWAPaths.xwa2_newsletter_leave_v2)
		},

		newsletterMute: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.MUTE, XWAPaths.xwa2_newsletter_mute_v2)
		},

		newsletterUnmute: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNMUTE, XWAPaths.xwa2_newsletter_unmute_v2)
		},

		newsletterUpdateName: async (jid: string, name: string) => {
			return await newsletterUpdate(jid, { name })
		},

		newsletterUpdateDescription: async (jid: string, description: string) => {
			return await newsletterUpdate(jid, { description })
		},

		newsletterUpdatePicture: async (jid: string, content: WAMediaUpload) => {
			const { img } = await generateProfilePicture(content)
			return await newsletterUpdate(jid, { picture: img.toString('base64') })
		},

		newsletterRemovePicture: async (jid: string) => {
			return await newsletterUpdate(jid, { picture: '' })
		},

		newsletterReactMessage: async (jid: string, serverId: string, reaction?: string) => {
			// WASmaxMessagePublishNewsletterRPC expects a message stanza ID (WAWebMsgKey.newId), not an IQ tag,
			// and reports rejections on the <ack error="..."> attribute rather than an <error> child node.
			const result = await query({
				tag: 'message',
				attrs: {
					to: jid,
					...(reaction ? {} : { edit: '7' }),
					type: 'reaction',
					server_id: serverId,
					id: generateMessageIDV2(sock.authState?.creds?.me?.id)
				},
				content: [
					{
						tag: 'reaction',
						attrs: reaction ? { code: reaction } : {}
					}
				]
			})
			if (result?.attrs?.error) {
				throw new Boom('Server rejected the newsletter reaction', {
					statusCode: Number(result.attrs.error) || 502,
					data: result
				})
			}
		},

		newsletterFetchMessages: async (jid: string, count: number, since: number, after: number) => {
			const messageUpdateAttrs: { count: string; since?: string; after?: string } = {
				count: count.toString()
			}
			if (typeof since === 'number') {
				messageUpdateAttrs.since = since.toString()
			}

			if (after) {
				messageUpdateAttrs.after = after.toString()
			}

			const result = await query({
				tag: 'iq',
				attrs: {
					id: generateMessageTag(),
					type: 'get',
					xmlns: 'newsletter',
					to: jid
				},
				content: [
					{
						tag: 'message_updates',
						attrs: messageUpdateAttrs
					}
				]
			})
			return result
		},

		subscribeNewsletterUpdates: async (jid: string): Promise<{ duration: string } | null> => {
			const result = await query({
				tag: 'iq',
				attrs: {
					id: generateMessageTag(),
					type: 'set',
					xmlns: 'newsletter',
					to: jid
				},
				content: [{ tag: 'live_updates', attrs: {}, content: [] }]
			})
			const liveUpdatesNode = getBinaryNodeChild(result, 'live_updates')
			const duration = liveUpdatesNode?.attrs?.duration
			return duration ? { duration: duration } : null
		},

		newsletterAdminCount: async (jid: string): Promise<number> => {
			const response = await executeWMexQuery<{ admin_count: number }>(
				{ newsletter_id: jid },
				QueryIds.ADMIN_COUNT,
				XWAPaths.xwa2_newsletter_admin_count
			)
			return response.admin_count
		},

		newsletterChangeOwner: async (jid: string, newOwnerJid: string) => {
			await executeWMexQuery(
				{ newsletter_id: jid, user_id: newOwnerJid },
				QueryIds.CHANGE_OWNER,
				XWAPaths.xwa2_newsletter_change_owner
			)
		},

		newsletterDemote: async (jid: string, userJid: string) => {
			await executeWMexQuery({ newsletter_id: jid, user_id: userJid }, QueryIds.DEMOTE, XWAPaths.xwa2_newsletter_demote)
		},

		newsletterDelete: async (jid: string) => {
			await executeWMexQuery({ newsletter_id: jid }, QueryIds.DELETE, XWAPaths.xwa2_newsletter_delete_v2)
		}
	}
}

export type NewsletterSocket = ReturnType<typeof makeNewsletterSocket>
