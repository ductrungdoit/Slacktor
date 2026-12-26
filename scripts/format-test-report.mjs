import fs from "node:fs"
import path from "node:path"

const STICKY_MARKER = "<!-- slacktor-unit-test-report -->"
const MAX_FAILED_ITEMS = 20
const MAX_FAILURE_MESSAGE_CHARS = 160
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g")

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === "--results" || token === "--coverage" || token === "--out") {
      args[token.slice(2)] = argv[i + 1]
      i += 1
    }
  }
  return args
}

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return undefined
  return JSON.parse(fs.readFileSync(filePath, "utf8"))
}

function formatUtcTimestamp(date) {
  const iso = date.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

function formatDuration(durationMs) {
  if (durationMs < 60_000) {
    const seconds = (durationMs / 1000).toFixed(1).replace(/\.0$/, "")
    return `${seconds}s`
  }
  const totalSeconds = Math.round(durationMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds}s`
}

function resolveDurationMs(results) {
  const envDuration = process.env.DURATION_MS
  if (envDuration !== undefined && envDuration.trim() !== "") {
    const parsed = Number(envDuration)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  if (!results) return undefined
  const startTime = typeof results.startTime === "number" ? results.startTime : undefined
  const endTimes = Array.isArray(results.testResults)
    ? results.testResults.map((suite) => suite.endTime).filter((value) => typeof value === "number")
    : []
  if (startTime !== undefined && endTimes.length > 0) {
    return Math.max(0, Math.max(...endTimes) - startTime)
  }
  return undefined
}

function stripAnsi(text) {
  return text.replace(ANSI_ESCAPE_RE, "")
}

function summarizeFailureMessage(raw) {
  if (typeof raw !== "string") return ""
  const firstLine =
    stripAnsi(raw)
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .find(Boolean) ?? ""
  const trimmed =
    firstLine.length > MAX_FAILURE_MESSAGE_CHARS
      ? `${firstLine.slice(0, MAX_FAILURE_MESSAGE_CHARS - 1)}…`
      : firstLine
  return trimmed.replace(/`/g, "'")
}

function escapeInline(text) {
  return String(text).replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/`/g, "'")
}

function collectFailures(results) {
  if (!Array.isArray(results?.testResults)) return []
  const failures = []
  for (const suite of results.testResults) {
    const file = suite.name
      ? path.relative(process.cwd(), suite.name).replace(/\\/g, "/")
      : "(unknown file)"
    const assertions = Array.isArray(suite.assertionResults) ? suite.assertionResults : []
    const failedAssertions = assertions.filter((assertion) => assertion.status === "failed")
    for (const assertion of failedAssertions) {
      failures.push({
        file,
        name: assertion.fullName || assertion.title || "(unnamed test)",
        message: summarizeFailureMessage(assertion.failureMessages?.[0]),
      })
    }
    if (suite.status === "failed" && failedAssertions.length === 0) {
      failures.push({
        file,
        name: "(suite error)",
        message: summarizeFailureMessage(suite.message) || "Suite failed to execute",
      })
    }
  }
  return failures
}

function getCoverageDot(pct) {
  if (pct >= 80) return "🟢"
  if (pct >= 50) return "🟡"
  return "🔴"
}

function formatPct(pct) {
  return `${Number(pct.toFixed(2))}%`
}

function appendCoverageSection(lines, coverageSummary) {
  lines.push("### Coverage (whole repo)", "")
  const total = coverageSummary?.total
  if (!total) {
    lines.push("_Coverage summary unavailable._")
    return
  }
  const metrics = [
    ["Statements", total.statements],
    ["Branches", total.branches],
    ["Functions", total.functions],
    ["Lines", total.lines],
  ]
  lines.push("| Metric | Coverage | Covered / Total |")
  lines.push("| :--- | :---: | :---: |")
  for (const [label, metric] of metrics) {
    if (!metric) continue
    lines.push(
      `| ${label} | ${getCoverageDot(metric.pct)} ${formatPct(metric.pct)} | ${metric.covered} / ${metric.total} |`,
    )
  }
}

function formatMetadataLine() {
  const rawSha = (process.env.COMMIT_SHA ?? "").trim()
  const shortSha = rawSha ? rawSha.slice(0, 7) : "local"
  const runUrl = (process.env.WORKFLOW_RUN_URL ?? "").trim()
  const updatedAt = formatUtcTimestamp(new Date())
  const metaParts = [`Commit \`${shortSha}\``]
  if (runUrl) metaParts.push(`[workflow run](${runUrl})`)
  metaParts.push(`updated ${updatedAt}`)
  return metaParts.join(" · ")
}

function formatReport(results, coverageSummary) {
  const durationMs = resolveDurationMs(results)

  if (!results) {
    const lines = [
      STICKY_MARKER,
      "## ❌ Unit Tests",
      "",
      formatMetadataLine(),
      "",
      "> Test runner exited before writing `test-results.json`. See the workflow run logs for details.",
      "",
    ]
    if (durationMs !== undefined) {
      lines.push(`Duration: ${formatDuration(durationMs)}`, "")
    }
    if (coverageSummary?.total) {
      appendCoverageSection(lines, coverageSummary)
    }
    return `${lines.join("\n")}\n`
  }

  const passedSuites = results.numPassedTestSuites ?? 0
  const failedSuites = results.numFailedTestSuites ?? 0
  const skippedSuites = results.numPendingTestSuites ?? 0
  const totalSuites = results.numTotalTestSuites ?? passedSuites + failedSuites + skippedSuites

  const passedTests = results.numPassedTests ?? 0
  const failedTests = results.numFailedTests ?? 0
  const skippedTests = (results.numPendingTests ?? 0) + (results.numTodoTests ?? 0)
  const totalTests = results.numTotalTests ?? passedTests + failedTests + skippedTests

  const ok = results.success === true && failedTests === 0 && failedSuites === 0
  const statusIcon = ok ? "✅" : "❌"

  const lines = [
    STICKY_MARKER,
    `## ${statusIcon} Unit Tests`,
    "",
    formatMetadataLine(),
    "",
    "| | Passed | Failed | Skipped | Total |",
    "| :--- | ---: | ---: | ---: | ---: |",
    `| Test suites | ${passedSuites} | ${failedSuites} | ${skippedSuites} | ${totalSuites} |`,
    `| Tests | ${passedTests} | ${failedTests} | ${skippedTests} | ${totalTests} |`,
    "",
    `Duration: ${formatDuration(durationMs ?? 0)}`,
    "",
  ]

  const failures = collectFailures(results)
  if (failures.length > 0) {
    lines.push("<details>")
    lines.push(`<summary>Failed tests (${failures.length})</summary>`, "")
    for (const failure of failures.slice(0, MAX_FAILED_ITEMS)) {
      lines.push(`- \`${failure.file}\` › ${escapeInline(failure.name)}`)
      if (failure.message) {
        lines.push(`  \`${failure.message}\``)
      }
    }
    if (failures.length > MAX_FAILED_ITEMS) {
      lines.push(
        `- _…and ${failures.length - MAX_FAILED_ITEMS} more. See the workflow run logs for the full output._`,
      )
    }
    lines.push("", "</details>", "")
  }

  appendCoverageSection(lines, coverageSummary)
  return `${lines.join("\n")}\n`
}

const args = parseArgs(process.argv.slice(2))
if (!args.results) {
  console.error(
    "Usage: node scripts/format-test-report.mjs --results <path> [--coverage <path>] [--out <path>]",
  )
  process.exit(1)
}

const results = readJsonIfExists(args.results)
const coverageSummary = readJsonIfExists(args.coverage)
const markdown = formatReport(results, coverageSummary)

if (args.out) {
  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  fs.writeFileSync(args.out, markdown, "utf8")
} else {
  process.stdout.write(markdown)
}
