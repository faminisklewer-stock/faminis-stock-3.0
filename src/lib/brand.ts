import logoMark from '../assets/logo-mark.png?inline'

export const APP_NAME = 'Faminis Stock'
export const STORE_NAME = 'Faminis Barokah'
// Inlined so the PDF export can embed it without a network request.
export const LOGO_MARK: string = logoMark

// Window event fired after a mutation so open views reload their data.
export const DATA_CHANGED_EVENT = 'faminis:data-changed'

export const storageKeys = {
  lastMenu: (profileId: string) => `faminis:last-menu:${profileId}`,
  cart: (profileId: string) => `faminis:cart:${profileId}`,
}
