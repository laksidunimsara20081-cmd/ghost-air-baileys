import { proto } from 'protococktail'
import { DEFAULT_CONNECTION_CONFIG } from '../../Defaults'
import { initAuthCreds } from '../../Utils/auth-utils'
import { Browsers } from '../../Utils/browser-utils'
import { generateRegistrationNode } from '../../Utils/validate-connection'

describe('generateRegistrationNode', () => {
	it('advertises group history support in the companion history sync config, as WA Web does', () => {
		const payload = generateRegistrationNode(initAuthCreds(), DEFAULT_CONNECTION_CONFIG)
		const props = proto.DeviceProps.decode(payload.devicePairingData!.deviceProps!)
		expect(props.historySyncConfig?.supportGroupHistory).toBe(true)
		expect(props.historySyncConfig?.supportMessageAssociation).toBe(true)
	})

	it.each([
		['macOS', Browsers.macOS('Desktop'), proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER],
		['Windows', Browsers.windows('Desktop'), proto.ClientPayload.WebInfo.WebSubPlatform.WIN_HYBRID]
	])('asks for full history as %s Desktop with a sub-platform WhatsApp accepts', (_, browser, webSubPlatform) => {
		const payload = generateRegistrationNode(initAuthCreds(), {
			...DEFAULT_CONNECTION_CONFIG,
			browser,
			syncFullHistory: true
		})
		expect(payload.webInfo?.webSubPlatform).toBe(webSubPlatform)

		const props = proto.DeviceProps.decode(payload.devicePairingData!.deviceProps!)
		expect(props.platformType).toBe(proto.DeviceProps.PlatformType.DESKTOP)
		expect(props.requireFullSync).toBe(true)
	})

	it('uses Platform.ANDROID and ANDROID_PHONE for Browsers.androidPhone', () => {
		const payload = generateRegistrationNode(initAuthCreds(), {
			...DEFAULT_CONNECTION_CONFIG,
			browser: Browsers.androidPhone('Chrome')
		})
		const props = proto.DeviceProps.decode(payload.devicePairingData!.deviceProps!)
		expect(payload.userAgent?.platform).toBe(proto.ClientPayload.UserAgent.Platform.ANDROID)
		expect(payload.userAgent?.device).toBe('Android')
		expect(payload.webInfo).toBeNull()
		expect(props.os).toBe('Chrome')
		expect(props.platformType).toBe(proto.DeviceProps.PlatformType.ANDROID_PHONE)
	})

	it.each([{ browser: Browsers.androidBusiness('Chrome') }, { browser: Browsers.androidPhone('Chrome', true) }])(
		'uses Platform.SMB_ANDROID and ANDROID_PHONE for WhatsApp Business ($browser)',
		({ browser }) => {
			const payload = generateRegistrationNode(initAuthCreds(), {
				...DEFAULT_CONNECTION_CONFIG,
				browser
			})
			const props = proto.DeviceProps.decode(payload.devicePairingData!.deviceProps!)
			expect(payload.userAgent?.platform).toBe(proto.ClientPayload.UserAgent.Platform.SMB_ANDROID)
			expect(payload.userAgent?.device).toBe('Android')
			expect(payload.webInfo).toBeNull()
			expect(props.os).toBe('Chrome')
			expect(props.platformType).toBe(proto.DeviceProps.PlatformType.ANDROID_PHONE)
		}
	)

	it('uses Platform.WEB and CHROME for desktop browsers', () => {
		const payload = generateRegistrationNode(initAuthCreds(), {
			...DEFAULT_CONNECTION_CONFIG,
			browser: Browsers.ubuntu('Chrome')
		})
		const props = proto.DeviceProps.decode(payload.devicePairingData!.deviceProps!)
		expect(payload.userAgent?.platform).toBe(proto.ClientPayload.UserAgent.Platform.WEB)
		expect(payload.userAgent?.device).toBe('Desktop')
		expect(payload.webInfo?.webSubPlatform).toBe(proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER)
		expect(props.os).toBe('Ubuntu')
		expect(props.platformType).toBe(proto.DeviceProps.PlatformType.CHROME)
	})
})
