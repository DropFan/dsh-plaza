/** 多语言 README 的共享类型与纯函数；客户端与 Host 都会引用本文件。 */

/** 规范化后的语言代码（通常是 ISO 639-1 的小写两字母代码）。 */
export type ReadmeLanguage = string
export type ReadmeOrigin = 'readme' | 'repository'

export interface ReadmeVariant {
  language: ReadmeLanguage
  origin: ReadmeOrigin
  path: string
  markdown: string
  document: string
}

export interface ReadmeVariantsResponse {
  variants: ReadmeVariant[]
}

const BASE_README = /^readme(?:\.(?:md|markdown))?$/iu
const VERSIONED_README = /^readme[._-]([\p{L}\p{N}_-]+?)(?:\.(?:md|markdown))?$/iu

const LANGUAGE_NAMES: Record<string, string> = {
  chinese: 'zh',
  '中文': 'zh',
  '简体中文': 'zh',
  '繁體中文': 'zh',
  'simplified-chinese': 'zh',
  'traditional-chinese': 'zh',
  english: 'en',
  japanese: 'ja',
  '日本語': 'ja',
  korean: 'ko',
  '한국어': 'ko',
  spanish: 'es',
  'español': 'es',
  french: 'fr',
  'français': 'fr',
  german: 'de',
  deutsch: 'de',
  italian: 'it',
  italiano: 'it',
  portuguese: 'pt',
  'português': 'pt',
  russian: 'ru',
  'русский': 'ru',
  ukrainian: 'uk',
  'українська': 'uk',
  dutch: 'nl',
  nederlands: 'nl',
  polish: 'pl',
  polski: 'pl',
  turkish: 'tr',
  'türkçe': 'tr',
  vietnamese: 'vi',
  'tiếng-việt': 'vi',
  indonesian: 'id',
  'bahasa-indonesia': 'id',
  malay: 'ms',
  'bahasa-melayu': 'ms',
  arabic: 'ar',
  'العربية': 'ar',
  hindi: 'hi',
  'हिन्दी': 'hi',
  thai: 'th',
  'ไทย': 'th',
  greek: 'el',
  'ελληνικά': 'el',
  hebrew: 'he',
  'עברית': 'he',
  swedish: 'sv',
  svenska: 'sv',
  danish: 'da',
  dansk: 'da',
  norwegian: 'no',
  norsk: 'no',
  finnish: 'fi',
  suomi: 'fi',
  czech: 'cs',
  'čeština': 'cs',
  hungarian: 'hu',
  magyar: 'hu',
  romanian: 'ro',
  'română': 'ro',
  bulgarian: 'bg',
  'български': 'bg',
  croatian: 'hr',
  hrvatski: 'hr',
  serbian: 'sr',
  'српски': 'sr',
  slovak: 'sk',
  'slovenčina': 'sk',
  persian: 'fa',
  'فارسی': 'fa',
  bengali: 'bn',
  'বাংলা': 'bn',
  urdu: 'ur',
  'اردو': 'ur',
  catalan: 'ca',
  'català': 'ca',
}

const LANGUAGE_CODE_ALIASES: Record<string, string> = {
  cn: 'zh',
  jp: 'ja',
  kr: 'ko',
  ua: 'uk',
  gr: 'el',
  iw: 'he',
  in: 'id',
}

function isKnownLanguageCode(code: string): boolean {
  if (!/^[a-z]{2,3}$/u.test(code)) return false
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code) !== undefined
  } catch {
    return true
  }
}

function languageFromToken(token: string): ReadmeLanguage | undefined {
  const normalized = token.trim().toLowerCase().replace(/[\s_.]+/gu, '-').replace(/^-+|-+$/gu, '')
  if (normalized === '') return undefined
  const named = LANGUAGE_NAMES[normalized]
  if (named !== undefined) return named
  const primary = normalized.split('-')[0] ?? ''
  const mapped = LANGUAGE_NAMES[primary] ?? LANGUAGE_CODE_ALIASES[primary] ?? primary
  return isKnownLanguageCode(mapped) ? mapped : undefined
}

/** 去掉目录后的文件名。 */
function baseName(name: string): string {
  return name.slice(name.lastIndexOf('/') + 1)
}

/** 文件名（不带目录）是否是官方会直接采用的 README。 */
export function isBaseReadme(name: string): boolean {
  return BASE_README.test(baseName(name))
}

/**
 * 从 `README.zh-CN.md`、`README_ES.md`、`README.japanese.md` 这类文件名中识别语言。
 * 支持 `./_/-` 分隔符；语言代码按主语言归一，例如 `en-US` 与 `en` 都得到 `en`。
 * 不含可识别语言标识的 README 文件名返回 undefined。
 */
export function explicitReadmeLanguage(name: string): ReadmeLanguage | undefined {
  const file = baseName(name)
  if (isBaseReadme(file)) return undefined
  const match = VERSIONED_README.exec(file)
  if (match === null) return undefined
  return languageFromToken(match[1]!)
}

/** 用语言自身的名称显示语言，例如 `zh` → 中文、`ru` → Русский；无法识别时退回大写代码。 */
export function readmeLanguageLabel(language: ReadmeLanguage): string {
  try {
    const label = new Intl.DisplayNames([language], { type: 'language', fallback: 'none' }).of(language)
    if (label !== undefined && label !== '') return label.charAt(0).toLocaleUpperCase(language) + label.slice(1)
  } catch {
    // 浏览器或运行时缺少该语言数据时使用代码作为名称。
  }
  return language.toUpperCase()
}

/** 常见拉丁文字语言的高频词，用于粗略识别没有语言后缀的 README。 */
const LATIN_HINTS: ReadonlyArray<readonly [string, ReadonlySet<string>]> = [
  ['en', new Set('the and to of is in for with on that this you are it as be by from or at an have not but your can'.split(' '))],
  ['es', new Set('el la los las de que y en un una para con por es se del al como mas pero sus este esta lo'.split(' '))],
  ['fr', new Set('le la les des de du et est pour avec dans un une que qui sur pas au aux ce cette par plus'.split(' '))],
  ['de', new Set('der die das und ist in den von zu mit für auf ein eine nicht sich dem des als auch es im'.split(' '))],
  ['it', new Set('il la gli le di e che per con un una sono del della in non questo questa da al come'.split(' '))],
  ['pt', new Set('o a os as de e que para com um uma não do da em por é no na como mais'.split(' '))],
  ['nl', new Set('de het een en van is in voor met op dat niet zijn aan te als je om'.split(' '))],
  ['pl', new Set('i w na do z się że jest dla nie od to jak po co oraz'.split(' '))],
  ['tr', new Set('ve bir bu için ile olarak olan daha gibi var çok'.split(' '))],
  ['id', new Set('dan yang di untuk dengan ini itu dari pada tidak adalah akan bisa dalam'.split(' '))],
  ['vi', new Set('và của cho với là các một trong được không này có để'.split(' '))],
]

/**
 * 粗略判断没有语言后缀的 README 的主体语言。去掉代码、图片、HTML 与 URL 后，
 * 先按文字系统识别，再用高频词区分常见拉丁文字语言；不确定时按英文处理。
 */
export function detectReadmeLanguage(markdown: string): ReadmeLanguage {
  const prose = markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/u, '')
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/gu, ' ')
    .replace(/`[^`\n]*`/gu, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, ' ')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\]\([^)]*\)/gu, '] ')
    .replace(/https?:\/\/[^\s)>]+/gu, ' ')
  const count = (pattern: RegExp): number => prose.match(pattern)?.length ?? 0
  const han = count(/\p{Script=Han}/gu)
  const latin = count(/\p{Script=Latin}/gu)
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)
  const hangul = count(/\p{Script=Hangul}/gu)
  const cyrillic = count(/\p{Script=Cyrillic}/gu)
  const arabic = count(/\p{Script=Arabic}/gu)
  const devanagari = count(/\p{Script=Devanagari}/gu)
  const thai = count(/\p{Script=Thai}/gu)
  const greek = count(/\p{Script=Greek}/gu)
  const hebrew = count(/\p{Script=Hebrew}/gu)
  if (kana >= 4) return 'ja'
  if (hangul >= 8) return 'ko'
  if (arabic >= 8) return 'ar'
  if (devanagari >= 8) return 'hi'
  if (thai >= 8) return 'th'
  if (greek >= 8) return 'el'
  if (hebrew >= 8) return 'he'
  if (cyrillic >= 8) return /[іїєґ]/iu.test(prose) ? 'uk' : 'ru'
  if (han >= 8 && han * 3 > latin) return 'zh'

  const words = prose.toLowerCase().match(/\p{Script=Latin}+/gu) ?? []
  if (words.length >= 20) {
    let best = 'en'
    let bestScore = 0
    let secondScore = 0
    for (const [language, hints] of LATIN_HINTS) {
      let score = 0
      for (const word of words) if (hints.has(word)) score += 1
      if (score > bestScore) {
        secondScore = bestScore
        bestScore = score
        best = language
      } else if (score > secondScore) {
        secondScore = score
      }
    }
    if (bestScore >= 3 && bestScore > secondScore) return best
  }
  return 'en'
}

export interface ReadmeRepository {
  readonly kind: 'github' | 'gitlab'
  readonly origin: string
  readonly project: string
}

/** 解析 GitHub/GitLab 的公开仓库地址，用于服务端读取及客户端解析相对链接。 */
export function parseReadmeRepository(value: string): ReadmeRepository | undefined {
  let raw = value.trim().replace(/^git\+/u, '')
  if (raw.startsWith('git@')) {
    const scp = /^git@([^:]+):(.+)$/u.exec(raw)
    if (scp === null) return undefined
    raw = `https://${scp[1]}/${scp[2]}`
  } else if (raw.startsWith('ssh://git@')) {
    raw = `https://${raw.slice('ssh://git@'.length)}`
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined
  const host = parsed.hostname.toLowerCase()
  let project = parsed.pathname.replace(/^\/+|\/+$/gu, '').replace(/\.git$/iu, '')
  if (host === 'github.com' || host === 'www.github.com') {
    const parts = project.split('/')
    if (parts.length < 2 || parts[0] === '' || parts[1] === '') return undefined
    return { kind: 'github', origin: 'https://github.com', project: `${parts[0]}/${parts[1]}` }
  }
  if (host === 'gitlab.com') {
    const marker = project.indexOf('/-/')
    if (marker !== -1) project = project.slice(0, marker)
    if (!project.includes('/')) return undefined
    return { kind: 'gitlab', origin: 'https://gitlab.com', project }
  }
  return undefined
}
