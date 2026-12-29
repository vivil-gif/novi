/** Twitch's own rules, from its Emote Formatting and Subscriber Badge guides (help.twitch.tv, read in December 2026). */
export type TwitchKind = 'emote' | 'badge'
export const TWITCH = {
  emote: { sizes: [112, 56, 28], png: 1_000_000, gif: 512_000, frames: 60 },
  badge: { sizes: [72, 36, 18], png: 25_000, gif: 0, frames: 1 }, // PNG only: Twitch takes no moving badges
} as const
export interface TwitchLook { kind: TwitchKind; fit: 'whole' | 'fill'; cut: boolean; frame: number }
export interface TwitchMade {
  /** Largest first. */
  files: { size: number; path: string; bytes: number; url?: string }[]
  animated: boolean
  /** Frames in the picture that was given, and in the result. */
  had: number; frames: number
  /** Nothing in it is see-through, which Twitch asks for. */
  opaque: boolean
  /** Smaller than the largest size. */
  small: boolean
}
export interface TwitchItem { name: string; kind: TwitchKind; files: { size: number; path: string }[] }
