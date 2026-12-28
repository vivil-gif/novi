// Every color theme. bg: behind everything, panel: side panels, well: slots and fields, act: things you can press, pick: the one you chose.
export interface Theme { name: string; bg: string; panel: string; well: string; act: string; actHi: string; pick: string; pickHi: string; onPick: string; text: string; soft: string; clouds?: string }
const T = (name: string, bg: string, panel: string, well: string, act: string, actHi: string, pick: string, pickHi: string, onPick: string, text: string, soft: string, clouds?: string): Theme => ({ name, bg, panel, well, act, actHi, pick, pickHi, onPick, text, soft, clouds })
export const THEMES = {
  simple: T('Simple', '#121315', '#1e2023', '#0a0b0c', '#3a3e43', '#484d53', '#1c66dc', '#216ee6', '#ffffff', '#f1f3f4', '#b3b9be'),
  original: T('Starlight', '#0a1122', '#17223f', '#0c142a', '#44567f', '#536999', '#2f69de', '#417bee', '#ffffff', '#e6edff', '#a9b8df'),
  blue: T('Blue', '#0b1030', '#131b48', '#060a20', '#1b2db0', '#2a40d2', '#cf7a00', '#e08c12', '#0d1233', '#f2f4ff', '#a9b5e8'),
  black: T('Black', '#0a0a0c', '#18181c', '#000000', '#303038', '#404049', '#c4c4ce', '#dadae2', '#0a0a0c', '#f3f3f6', '#a6a6b2', 'grayscale(1) brightness(.7)'),
  gray: T('Gray', '#25272b', '#33363c', '#191b1e', '#535963', '#646b77', '#d96f45', '#e8825a', '#1c0f09', '#f4f5f7', '#b9bec8', 'grayscale(.9)'),
  pink: T('Pink', '#2b0a1d', '#451233', '#1a0512', '#a81e66', '#c22d7a', '#f0699f', '#fa84b3', '#2b0a1d', '#fff0f6', '#e6a9c6', 'hue-rotate(95deg) saturate(1.25)'),
  sleepy: T('Sleepy', '#121d48', '#1b2a62', '#0d1638', '#3a50a8', '#4a62bc', '#f2c878', '#ffdc9a', '#17204a', '#eef2ff', '#b7c5f2'),
  grape: T('Grape', '#1b0c38', '#2b1656', '#100620', '#5b2bb8', '#6f3ad4', '#d99f1f', '#ebb43c', '#1b0c38', '#f6f0ff', '#c2addf', 'hue-rotate(35deg) saturate(1.2)'),
  forest: T('Forest', '#08201a', '#10352b', '#04130f', '#14694c', '#1a815e', '#d99a1f', '#ebae3a', '#08201a', '#effaf5', '#9fcab8', 'hue-rotate(-75deg) saturate(.8)'),
  ocean: T('Ocean', '#04202b', '#083646', '#021319', '#0b6a80', '#0d7990', '#ee7650', '#fa8d6a', '#04202b', '#edfaff', '#9cc8d6', 'hue-rotate(-40deg)'),
  cherry: T('Cherry', '#26060c', '#3f0d18', '#170307', '#9c1730', '#b8203d', '#e39a35', '#f2af52', '#26060c', '#fff0f1', '#e0a8b0', 'hue-rotate(120deg) saturate(1.2)'),
  cocoa: T('Cocoa', '#22140d', '#382217', '#140b06', '#7a4426', '#925432', '#dd9b45', '#ecb060', '#22140d', '#fdf4ec', '#d4b49e', 'hue-rotate(165deg) saturate(.7)'),
  sunset: T('Sunset', '#240f2e', '#3b1b4a', '#160819', '#8c2f78', '#a53c8e', '#f07a3a', '#ff9257', '#240f2e', '#fff1fa', '#d6acd6', 'hue-rotate(65deg) saturate(1.2)'),
}
export type ThemeName = keyof typeof THEMES
export const theme = (n?: string): Theme => THEMES[(n ?? '') as ThemeName] ?? THEMES.simple
