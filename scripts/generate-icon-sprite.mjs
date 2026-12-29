/**
 * Generates the SVG icon sprite file from `@remixicon/react` plus custom/brand glyphs.
 *
 * Usage: bun run scripts/generate-icon-sprite.mjs
 *
 * Scans `packages/ui/src` for `<Icon name="..." />`, typed `IconName` values,
 * and direct `#tr-*` sprite references, extracts SVG path data for every used
 * Remix Icon (plus explicit aliases and custom glyphs), and writes
 * `packages/ui/src/components/icon/sprite.ts`.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"

import { pialoMarkInner } from "./brand/mark.mjs"
import { brandAndCustomGlyphs } from "./icons/brand-glyphs.mjs"
import { openInAppGlyphs } from "./icons/open-in-apps.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, "..")
const remixPath = resolve(repoRoot, "node_modules/@remixicon/react/index.mjs")
const outPath = resolve(repoRoot, "packages/ui/src/components/icon/sprite.ts")

// Explicit sprite-name -> Remix Icon export overrides for non-matching names
// or solid variants whose default Remix counterpart is outlined.
const REMIX_ICON_ALIASES = new Map([
  ["arrow-up-right", "RiArrowRightUpLine"],
  ["blocks", "RiShapesLine"],
  ["gauge", "RiDashboard3Line"],
  ["mouse-pointer-2", "RiCursorLine"],
  ["pen-tool", "RiPenNibLine"],
  ["redo-2", "RiArrowGoForwardLine"],
  ["stop", "RiStopFill"],
  ["stop-large", "RiStopLargeFill"],
])

const customIconData = new Map([
  ...openInAppGlyphs,
  ...brandAndCustomGlyphs,
  // The Pialo D-and-chevron mark from scripts/brand, drawn on the 24 grid.
  ["pialo", pialoMarkInner()],
  // Command Code — corner squares + center square (official logo geometry).
  [
    "command-code",
    `<path fill="currentColor" d="M5.8 5.8h4.8v4.8h-4.8Z M13.4 5.8h4.8v4.8h-4.8Z M10.6 10.6h2.8v2.8h-2.8Z M5.8 13.4h4.8v4.8h-4.8Z M13.4 13.4h4.8v4.8h-4.8Z"/>`,
  ],
  // Linear logo, adapted from the supplied 100x100 mark to the 24x24 sprite viewBox.
  [
    "linear",
    `<g transform="translate(1.5 1.5) scale(0.21)"><path fill="currentColor" d="M1.22541 61.5228c-.2225-.9485.90748-1.5459 1.59638-.857L39.3342 97.1782c.6889.6889.0915 1.8189-.857 1.5964C20.0515 94.4522 5.54779 79.9485 1.22541 61.5228ZM.00189135 46.8891c-.01764375.2833.08887215.5599.28957165.7606L52.3503 99.7085c.2007.2007.4773.3075.7606.2896 2.3692-.1476 4.6938-.46 6.9624-.9259.7645-.157 1.0301-1.0963.4782-1.6481L2.57595 39.4485c-.55186-.5519-1.49117-.2863-1.648174.4782-.465915 2.2686-.77832 4.5932-.92588465 6.9624ZM4.21093 29.7054c-.16649.3738-.08169.8106.20765 1.1l64.77602 64.776c.2894.2894.7262.3742 1.1.2077 1.7861-.7956 3.5171-1.6927 5.1855-2.684.5521-.328.6373-1.0867.1832-1.5407L8.43566 24.3367c-.45409-.4541-1.21271-.3689-1.54074.1832-.99132 1.6686-1.88843 3.3994-2.68399 5.1855ZM12.6587 18.074c-.3701-.3701-.393-.9637-.0443-1.3541C21.7795 6.45931 35.1114 0 49.9519 0 77.5927 0 100 22.4073 100 50.0481c0 14.8405-6.4593 28.1724-16.7199 37.3375-.3903.3487-.984.3258-1.3542-.0443L12.6587 18.074Z"/></g>`,
  ],
  // Cloudflare logo, reduced to a single currentColor silhouette.
  [
    "cloudflare",
    `<g transform="translate(0.2 0.2) scale(0.18)"><path fill="currentColor" d="M87.295 89.022c.763-2.617.472-5.015-.8-6.796-1.163-1.635-3.125-2.58-5.488-2.689l-44.737-.581c-.291 0-.545-.145-.691-.363s-.182-.509-.109-.8c.145-.436.581-.763 1.054-.8l45.137-.581c5.342-.254 11.157-4.579 13.192-9.885l2.58-6.723c.109-.291.145-.581.073-.872-2.906-13.158-14.644-22.97-28.672-22.97-12.938 0-23.913 8.359-27.838 19.952a13.35 13.35 0 0 0-9.267-2.58c-6.215.618-11.193 5.597-11.811 11.811-.145 1.599-.036 3.162.327 4.615C10.104 70.051 2 78.337 2 88.549c0 .909.073 1.817.182 2.726a.895.895 0 0 0 .872.763h82.57c.472 0 .909-.327 1.054-.8l.617-2.216z"/><path fill="currentColor" d="M101.542 60.275c-.4 0-.836 0-1.236.036-.291 0-.545.218-.654.509l-1.744 6.069c-.763 2.617-.472 5.015.8 6.796 1.163 1.635 3.125 2.58 5.488 2.689l9.522.581c.291 0 .545.145.691.363.145.218.182.545.109.8-.145.436-.581.763-1.054.8l-9.924.582c-5.379.254-11.157 4.579-13.192 9.885l-.727 1.853c-.145.363.109.727.509.727h34.089c.4 0 .763-.254.872-.654.581-2.108.909-4.325.909-6.614 0-13.447-10.975-24.422-24.458-24.422"/></g>`,
  ],
])

const source = readFileSync(remixPath, "utf-8")

// --- Step 1: extract variable -> SVG path data from @remixicon/react ---
const varPathMap = new Map()
const varRegex = /(?:[,;]const |\),)([A-Za-z0-9_$]{1,4})=\([{]color:/g
const varPositions = []
let m
while ((m = varRegex.exec(source)) !== null) {
  varPositions.push({
    varName: m[1],
    start: m.index + m[0].length - 1,
  })
}

for (let i = 0; i < varPositions.length; i++) {
  const current = varPositions[i]
  const next = varPositions[i + 1]
  const end = next
    ? source.indexOf("))," + next.varName + "=(", current.start)
    : source.length
  if (end < 0 || end < current.start) continue
  const segment = source.slice(current.start, end)
  const paths = []
  for (const pm of segment.matchAll(/\w+\.createElement\("path",[{]d:"([^"]*)"/g)) {
    paths.push(pm[1])
  }
  if (paths.length > 0) {
    varPathMap.set(current.varName, paths)
  }
}

// --- Step 2: extract export mapping ---
const exportMatch = /export[{]([^}]+)[}]/.exec(source)
if (!exportMatch) {
  console.error("Could not find export mapping in @remixicon/react bundle")
  process.exit(1)
}

const nameToVar = new Map()
for (const entry of exportMatch[1].split(",")) {
  const parts = entry.trim().split(" as ")
  if (parts.length === 2) {
    nameToVar.set(parts[1].trim(), parts[0].trim())
  }
}

const invalidAliases = []
for (const [alias, riName] of REMIX_ICON_ALIASES) {
  if (!nameToVar.has(riName)) {
    invalidAliases.push(`${alias} -> ${riName}`)
  }
}
if (invalidAliases.length > 0) {
  console.error(`Invalid Remix Icon aliases:\n  ${invalidAliases.join("\n  ")}`)
  process.exit(1)
}

const remixToSpriteName = (name) => name
  .replace(/^Ri/, "")
  .replace(/Line$/, "")
  .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
  .replace(/([0-9])([A-Z])/g, "$1-$2")
  .toLowerCase()

const spriteNameToRi = new Map()
const hasRemixVariantSuffix = (name) => name.endsWith("Line") || name.endsWith("Fill")
const shouldPreferSpriteCandidate = (current, candidate) => {
  if (!current) return true
  if (!hasRemixVariantSuffix(candidate) && hasRemixVariantSuffix(current)) return true
  if (!hasRemixVariantSuffix(current)) return false
  if (candidate.endsWith("Line") && !current.endsWith("Line")) return true
  return false
}

for (const iconName of nameToVar.keys()) {
  const spriteName = remixToSpriteName(iconName)
  const current = spriteNameToRi.get(spriteName)
  if (shouldPreferSpriteCandidate(current, iconName)) {
    spriteNameToRi.set(spriteName, iconName)
  }
}

const nameToRi = (kebab) => {
  const parts = kebab.split("-")
  let result = "Ri"
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (i > 0 && /^\d/.test(part)) {
      result += part[0].toUpperCase() + part.slice(1)
    } else {
      result += part.charAt(0).toUpperCase() + part.slice(1)
    }
  }
  return result
}

// --- Step 3: scan packages/ui/src for used icon names ---
const srcDir = resolve(repoRoot, "packages/ui/src")

function findAllSourceFiles(dir) {
  const results = []
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry)
    try {
      const st = statSync(full)
      if (st.isDirectory()) {
        if (entry === "node_modules") continue
        results.push(...findAllSourceFiles(full))
      } else if (/\.(tsx?)$/.test(entry) && full !== outPath) {
        results.push(full)
      }
    } catch { /* skip */ }
  }
  return results
}

const allSrcFiles = findAllSourceFiles(srcDir)
const usedRemixIcons = new Map() // spriteName -> RiIconName
const usedCustomIcons = new Set()

const addKebabIcon = (kebab) => {
  if (customIconData.has(kebab)) {
    usedCustomIcons.add(kebab)
    return true
  }

  const aliasRiName = REMIX_ICON_ALIASES.get(kebab)
  if (aliasRiName) {
    usedRemixIcons.set(kebab, aliasRiName)
    return true
  }

  const exactRiName = spriteNameToRi.get(kebab)
  if (exactRiName && !hasRemixVariantSuffix(exactRiName)) {
    usedRemixIcons.set(kebab, exactRiName)
    return true
  }

  for (const suffix of ["Line", "Fill", ""]) {
    const riName = nameToRi(kebab) + suffix
    if (nameToVar.has(riName)) {
      usedRemixIcons.set(kebab, riName)
      return true
    }
  }

  if (exactRiName) {
    usedRemixIcons.set(kebab, exactRiName)
    return true
  }

  return false
}

const addIconLiterals = (content) => {
  const iconLiteralRegex = /["']([a-z][a-z0-9-]*)["']/g
  let literal
  while ((literal = iconLiteralRegex.exec(content)) !== null) {
    addKebabIcon(literal[1])
  }
}

function findMatchingBrace(content, openBraceIndex) {
  let depth = 0
  let quote = null
  let escaped = false
  let lineComment = false
  let blockComment = false

  for (let i = openBraceIndex; i < content.length; i++) {
    const char = content[i]
    const next = content[i + 1]

    if (lineComment) {
      if (char === "\n") lineComment = false
      continue
    }

    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false
        i++
      }
      continue
    }

    if (quote) {
      if (escaped) {
        escaped = false
      } else if (char === "\\") {
        escaped = true
      } else if (char === quote) {
        quote = null
      }
      continue
    }

    if (char === "/" && next === "/") {
      lineComment = true
      i++
      continue
    }

    if (char === "/" && next === "*") {
      blockComment = true
      i++
      continue
    }

    if (char === "\"" || char === "'" || char === "`") {
      quote = char
      continue
    }

    if (char === "{") {
      depth++
    } else if (char === "}") {
      depth--
      if (depth === 0) return i
    }
  }

  return -1
}

const addIconNameFunctionReturns = (content) => {
  const addReturnLiterals = (body) => {
    const returnRegex = /\breturn\s+["']([a-z][a-z0-9-]*)["']/g
    let returnMatch
    while ((returnMatch = returnRegex.exec(body)) !== null) {
      addKebabIcon(returnMatch[1])
    }
  }

  const functionRegex = /function\s+\w+\s*\([^)]*\)\s*:\s*IconName(?:\s*\|\s*null)?\s*{/g
  let match
  while ((match = functionRegex.exec(content)) !== null) {
    const openBraceIndex = content.indexOf("{", match.index)
    if (openBraceIndex === -1) continue

    const closeBraceIndex = findMatchingBrace(content, openBraceIndex)
    if (closeBraceIndex === -1) continue

    addReturnLiterals(content.slice(openBraceIndex + 1, closeBraceIndex))
    functionRegex.lastIndex = closeBraceIndex + 1
  }

  const arrowRegex = /\b(?:const|let|var)\s+\w+\s*=\s*\([^)]*\)\s*:\s*IconName(?:\s*\|\s*null)?\s*=>\s*{/g
  while ((match = arrowRegex.exec(content)) !== null) {
    const openBraceIndex = match.index + match[0].length - 1
    const closeBraceIndex = findMatchingBrace(content, openBraceIndex)
    if (closeBraceIndex === -1) continue

    addReturnLiterals(content.slice(openBraceIndex + 1, closeBraceIndex))
    arrowRegex.lastIndex = closeBraceIndex + 1
  }
}

const addTypedIconNameRecords = (content) => {
  const recordRegex = /:\s*Record<[^>]*IconName[^>]*>\s*=\s*{/g
  let match
  while ((match = recordRegex.exec(content)) !== null) {
    const openBraceIndex = content.indexOf("{", match.index)
    if (openBraceIndex === -1) continue

    const closeBraceIndex = findMatchingBrace(content, openBraceIndex)
    if (closeBraceIndex === -1) continue

    addIconLiterals(content.slice(openBraceIndex + 1, closeBraceIndex))
    recordRegex.lastIndex = closeBraceIndex + 1
  }

  const satisfiesRecordRegex = /(?:=|\breturn|\bdefault)\s*\(?\s*{/g
  while ((match = satisfiesRecordRegex.exec(content)) !== null) {
    const openBraceIndex = match.index + match[0].length - 1
    const closeBraceIndex = findMatchingBrace(content, openBraceIndex)
    if (closeBraceIndex === -1) continue

    const trailing = content.slice(closeBraceIndex + 1, closeBraceIndex + 220)
    if (/^\s*\)?\s*(?:as\s+const\s+)?satisfies\s+(?:(?:Readonly|Partial)<)?Record<[\s\S]*?\bIconName\b/.test(trailing)) {
      addIconLiterals(content.slice(openBraceIndex + 1, closeBraceIndex))
      satisfiesRecordRegex.lastIndex = closeBraceIndex + 1
    }
  }
}

const addIconNameVariableAssignments = (content) => {
  if (!/<Icon\b/.test(content)) return

  const variableRegex = /\b(?:const|let|var)\s+\w*IconName\b[^=]*=\s*([\s\S]*?);/g
  let match
  while ((match = variableRegex.exec(content)) !== null) {
    const initializer = match[1]
    const directLiteral = /^\s*["']([a-z][a-z0-9-]*)["']/.exec(initializer)
    if (directLiteral) {
      addKebabIcon(directLiteral[1])
    }

    const branchLiteralRegex = /(?:\?\?|[?:])\s*["']([a-z][a-z0-9-]*)["']/g
    let branchLiteral
    while ((branchLiteral = branchLiteralRegex.exec(initializer)) !== null) {
      addKebabIcon(branchLiteral[1])
    }
  }
}

for (const file of allSrcFiles) {
  const content = readFileSync(file, "utf-8")

  // Scan <Icon name="..." /> patterns
  const iconNameRegex = /<Icon\b[^>]*\bname=(?:["']([^"']+)["']|{\s*["']([^"']+)["']\s*})/g
  let nm
  while ((nm = iconNameRegex.exec(content)) !== null) {
    addKebabIcon(nm[1] || nm[2])
  }
  // And every literal of a conditional name, e.g. name={pending ? "loader-4" : "gift"}.
  for (const expression of content.matchAll(/<Icon\b[^>]*?\bname=\{([^{}]*)\}/g)) {
    for (const literal of expression[1].matchAll(/["']([a-z][a-z0-9-]*)["']/g)) addKebabIcon(literal[1])
  }

  // Scan icon: 'kebab-name' / Icon: 'kebab-name' in object literals,
  // including a conditional expression that picks between names.
  const iconPropRegex = /\b[Ii]con:\s*([^,\n}]+)/g
  let ip
  while ((ip = iconPropRegex.exec(content)) !== null) {
    addIconLiterals(ip[1])
  }

  // Scan JSX props named icon/Icon with a string literal value.
  const iconJsxPropRegex = /\b[Ii]con=(?:["']([^"']+)["']|{\s*["']([^"']+)["']\s*})/g
  let jp
  while ((jp = iconJsxPropRegex.exec(content)) !== null) {
    addKebabIcon(jp[1] || jp[2])
  }

  // Scan direct sprite symbol href references like "#tr-folder-3-fill".
  for (const match of content.matchAll(/["']#tr-([a-z][a-z0-9-]*)["']/g)) {
    addKebabIcon(match[1])
  }

  addIconNameFunctionReturns(content)
  addTypedIconNameRecords(content)
  addIconNameVariableAssignments(content)
  // Shared constants can live outside JSX files and need no naming suffix.
  for (const match of content.matchAll(/\b(?:const|let|var)\s+\w+\s*:\s*IconName\s*=\s*["']([a-z][a-z0-9-]*)["']/g)) {
    addKebabIcon(match[1])
  }
}

// Keep `git-pull-request` available for ProgressGlyph even when static UI uses another icon.
addKebabIcon("git-pull-request")

console.log(`Found ${usedRemixIcons.size} Remix icons and ${usedCustomIcons.size} custom/brand icons used in source`)

// --- Step 4: build sprite data ---
const iconEntries = []
for (const [spriteName, riName] of [...usedRemixIcons.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  const varName = nameToVar.get(riName)
  if (!varName) {
    console.error(`Unknown Remix icon: ${spriteName} -> ${riName}`)
    process.exit(1)
  }
  const paths = varPathMap.get(varName)
  if (!paths || paths.length === 0) {
    console.error(`No path data for Remix icon: ${spriteName} -> ${riName} (var: ${varName})`)
    process.exit(1)
  }
  const svgContent = paths.map((d) => `<path d="${d}" fill="currentColor"/>`).join("")
  iconEntries.push({ name: spriteName, content: svgContent })
}

for (const iconName of [...usedCustomIcons].sort()) {
  iconEntries.push({ name: iconName, content: customIconData.get(iconName) })
}

// --- Step 5: write sprite.ts ---
const spriteLines = iconEntries
  .sort((left, right) => left.name.localeCompare(right.name))
  .map(({ name, content }) => `  "${name}": \`${content}\`,`)

const spriteContent = `// This file is auto-generated by scripts/generate-icon-sprite.mjs
// Do not edit manually. Run the script to update.

export const iconSpriteData = {
${spriteLines.join("\n")}
} as const satisfies Record<string, string>;
`

writeFileSync(outPath, spriteContent, "utf-8")
console.log(`\nGenerated Remix Icon sprite data for ${iconEntries.length} icons → ${outPath}`)
console.log(`Total sprite size: ${Buffer.byteLength(spriteContent).toLocaleString()} bytes`)
