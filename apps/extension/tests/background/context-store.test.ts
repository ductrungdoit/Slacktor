import { beforeEach, describe, expect, it, vi } from "vitest"

import { makeMessage } from "../common/fixtures"

describe("background/context-store", () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it("saves context messages, preserves matching-text translations, clears on edit, and truncates long translations", async () => {
    const {
      getCausalChannelMessages,
      getThreadContext,
      saveContextMessage,
      saveContextMessageTranslation,
    } = await import("../../src/background/context-store")

    const first = makeMessage({
      messageId: "1700000100.000100",
      timestamp: "1700000100.000100",
      sourceText: "First message",
    })
    const second = makeMessage({
      messageId: "1700000200.000100",
      timestamp: "1700000200.000100",
      sourceText: "Second message",
    })

    const longTranslation = "x".repeat(700)
    await saveContextMessage(first, {
      translation: longTranslation,
      targetLanguage: " Vietnamese ",
    })
    await saveContextMessage(first) // same sourceText -> preserves existing translation

    const channelCtx = await getThreadContext(second, "vietnamese")
    expect(channelCtx).toHaveLength(1)
    expect(channelCtx[0]?.translatedText).toHaveLength(600)

    // Edited sourceText clears stale translation
    const editedFirst = { ...first, sourceText: "Edited first message" }
    await saveContextMessage(editedFirst)
    const afterEdit = await getCausalChannelMessages(second)
    expect(afterEdit[0]?.translatedText).toBeUndefined()

    // Sentinel translation is ignored, valid translation updates entry
    await saveContextMessageTranslation(editedFirst, "__SLKT_SAME_LANG__", "Vietnamese")
    await saveContextMessageTranslation(editedFirst, "Tin nhắn đã sửa", "Vietnamese")
    const afterUpdate = await getThreadContext(second, "Vietnamese")
    expect(afterUpdate[0]?.translatedText).toBe("Tin nhắn đã sửa")
  })

  it("enforces causal channel window, 3-hour session gap, and excludes non-root thread replies", async () => {
    const { getCausalChannelMessages, saveContextMessage } =
      await import("../../src/background/context-store")

    // Older session (>3h gap before next message)
    await saveContextMessage(
      makeMessage({
        messageId: "1700000000.000100",
        timestamp: "1700000000.000100",
        sourceText: "Old session",
      }),
    )
    // Current session messages (within 3h)
    await saveContextMessage(
      makeMessage({
        messageId: "1700012000.000100",
        timestamp: "1700012000.000100",
        threadRootTs: "1700012000.000100",
        sourceText: "Thread root in channel",
      }),
    )
    // Internal thread reply should be excluded from main channel causal context
    await saveContextMessage(
      makeMessage({
        messageId: "1700012050.000100",
        timestamp: "1700012050.000100",
        threadRootTs: "1700012000.000100",
        messageKind: "thread-reply",
        sourceText: "Thread reply only",
      }),
    )
    await saveContextMessage(
      makeMessage({
        messageId: "1700012100.000100",
        timestamp: "1700012100.000100",
        sourceText: "Recent channel msg",
      }),
    )

    const target = makeMessage({
      messageId: "1700012200.000100",
      timestamp: "1700012200.000100",
      sourceText: "Target",
    })
    const causal = await getCausalChannelMessages(target)
    expect(causal.map((item) => item.sourceText)).toEqual([
      "Thread root in channel",
      "Recent channel msg",
    ])
  })

  it("builds thread plans with channel bridge for new threads and incremental summaries for long threads", async () => {
    const { buildThreadContextPlan, getThreadSummary, saveContextMessage } =
      await import("../../src/background/context-store")

    // Preceding channel messages before thread root (within 30m bridge window)
    await saveContextMessage(
      makeMessage({
        messageId: "1700000800.000100",
        timestamp: "1700000800.000100",
        sourceText: "Channel context 1",
      }),
    )
    const root = makeMessage({
      messageId: "1700001000.000100",
      timestamp: "1700001000.000100",
      threadRootTs: "1700001000.000100",
      sourceText: "Root question",
    })
    await saveContextMessage(root)

    const summarize = vi.fn(async () => "Rolling summary")

    const shortTarget = makeMessage({
      messageId: "1700001010.000100",
      timestamp: "1700001010.000100",
      threadRootTs: "1700001000.000100",
      messageKind: "thread-reply",
      sourceText: "First reply",
    })
    const shortPlan = await buildThreadContextPlan(shortTarget, summarize, "Vietnamese")
    expect(shortPlan.scopeType).toBe("thread")
    expect(shortPlan.rootMessage?.sourceText).toBe("Root question")
    expect(shortPlan.channelBridgeMessages?.map((m) => m.sourceText)).toEqual(["Channel context 1"])
    expect(summarize).not.toHaveBeenCalled()

    // Add enough replies to exceed RECENT_CONTEXT_MESSAGES (8) and trigger summary
    for (let i = 1; i <= 10; i += 1) {
      const ts = `17000010${String(10 + i).padStart(2, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          messageId: ts,
          timestamp: ts,
          threadRootTs: "1700001000.000100",
          messageKind: "thread-reply",
          sourceText: `Reply ${i}`,
        }),
      )
    }

    const deepTarget = makeMessage({
      messageId: "1700001099.000100",
      timestamp: "1700001099.000100",
      threadRootTs: "1700001000.000100",
      messageKind: "thread-reply",
      sourceText: "Deep reply",
    })
    const deepPlan = await buildThreadContextPlan(deepTarget, summarize, "Vietnamese")
    expect(deepPlan.scopeType).toBe("thread")
    expect(deepPlan.recentMessages.length).toBeLessThanOrEqual(8)
    expect(summarize).toHaveBeenCalledTimes(1)

    // Wait for background summary save microtasks
    await new Promise((resolve) => setTimeout(resolve, 20))
    const saved = await getThreadSummary("T1:C1:1700001000.000100")
    expect(saved?.summary).toBe("Rolling summary")
  })

  it("inspects thread context by Slack permalink and repairs missing threadRootTs", async () => {
    const {
      clearContextStore,
      clearThreadSummaries,
      inspectThreadContextByUrl,
      saveContextMessage,
      saveThreadSummary,
    } = await import("../../src/background/context-store")

    await expect(
      inspectThreadContextByUrl("https://not-slack.local/invalid"),
    ).resolves.toMatchObject({
      context: [],
      reason: "Invalid Slack message URL.",
    })

    await expect(
      inspectThreadContextByUrl("https://app.slack.com/archives/C1/p1700000000000100"),
    ).resolves.toMatchObject({
      context: [],
      reason: "Message is not in Slacktor context storage yet. Open its channel or thread first.",
    })

    await saveContextMessage(
      makeMessage({
        messageId: "1700000000.000100",
        timestamp: "1700000000.000100",
        threadRootTs: "1700000000.000100",
        sourceText: "Root",
      }),
    )
    // Saved without threadRootTs initially
    await saveContextMessage(
      makeMessage({
        messageId: "1700000050.000200",
        timestamp: "1700000050.000200",
        sourceText: "Reply without threadRootTs",
      }),
    )

    const inspected = await inspectThreadContextByUrl(
      "https://workspace.slack.com/archives/C1/p1700000050000200?thread_ts=1700000000.000100",
    )
    expect(inspected.threadRootTs).toBe("1700000000.000100")
    expect(inspected.threadKey).toBe("T1:C1:1700000000.000100")
    expect(inspected.context.map((m) => m.sourceText)).toContain("Root")

    await saveThreadSummary({
      threadKey: "T1:C1:1700000000.000100",
      summary: "Summary",
      sourceFingerprint: "abc",
      updatedAt: Date.now(),
    })
    await clearThreadSummaries()
    await clearContextStore()
  })

  it("rejects stale saveContextMessageTranslation when sourceText has changed and survives concurrent writes", async () => {
    const { getCausalChannelMessages, saveContextMessage, saveContextMessageTranslation } =
      await import("../../src/background/context-store")

    const original = makeMessage({
      messageId: "1700000100.000100",
      timestamp: "1700000100.000100",
      sourceText: "Original text",
    })
    const edited = { ...original, sourceText: "Edited text" }
    const target = makeMessage({
      messageId: "1700000200.000100",
      timestamp: "1700000200.000100",
      sourceText: "Target",
    })

    // Save original, edit it, then a stale translation for original arrives
    await saveContextMessage(original)
    await saveContextMessage(edited)
    await saveContextMessageTranslation(original, "Bản dịch cũ", "Vietnamese")

    const afterStale = await getCausalChannelMessages(target)
    expect(afterStale[0]?.sourceText).toBe("Edited text")
    expect(afterStale[0]?.translatedText).toBeUndefined()

    // Concurrent saveContextMessage + saveContextMessageTranslation for matching sourceText preserves translation
    await Promise.all([
      saveContextMessage(edited),
      saveContextMessageTranslation(edited, "Bản dịch mới", "Vietnamese"),
    ])
    const afterConcurrent = await getCausalChannelMessages(target)
    expect(afterConcurrent[0]?.translatedText).toBe("Bản dịch mới")
  })

  it("triggers channel summaries at >=12 messages with 60s cooldown and watermark step 6", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const startTime = new Date("2026-11-28T10:00:00Z").getTime()
    vi.setSystemTime(startTime)
    const { buildThreadContextPlan, getThreadSummary, saveContextMessage } =
      await import("../../src/background/context-store")

    for (let i = 1; i <= 12; i += 1) {
      const ts = `1700000${String(100 + i).padStart(3, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          messageId: ts,
          timestamp: ts,
          sourceText: `Channel msg ${i}`,
        }),
      )
    }

    const summarize = vi
      .fn()
      .mockResolvedValueOnce("Channel summary 1")
      .mockResolvedValueOnce("Channel summary 2")

    const target1 = makeMessage({
      messageId: "1700000200.000100",
      timestamp: "1700000200.000100",
      sourceText: "Current msg",
    })
    const plan1 = await buildThreadContextPlan(target1, summarize, "Vietnamese")
    expect(plan1.scopeType).toBe("channel")
    expect(plan1.recentMessages).toHaveLength(6)
    expect(summarize).toHaveBeenCalledTimes(1)

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((await getThreadSummary("channel:T1:C1"))?.summary).toBe("Channel summary 1")

    // Add 6 more messages within 60s -> blocked by cooldown
    for (let i = 13; i <= 18; i += 1) {
      const ts = `1700000${String(100 + i).padStart(3, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          messageId: ts,
          timestamp: ts,
          sourceText: `Channel msg ${i}`,
        }),
      )
    }
    const target2 = makeMessage({
      messageId: "1700000300.000100",
      timestamp: "1700000300.000100",
      sourceText: "Current msg 2",
    })
    await buildThreadContextPlan(target2, summarize, "Vietnamese")
    expect(summarize).toHaveBeenCalledTimes(1)

    // Advance past 60s cooldown -> watermark delta >= 6 triggers incremental summary update
    vi.setSystemTime(startTime + 60_000)
    const plan3 = await buildThreadContextPlan(target2, summarize, "Vietnamese")
    expect(plan3.summary).toBe("Channel summary 1")
    expect(summarize).toHaveBeenCalledTimes(2)
  })

  it("prunes >30-day expired context and enforces 150-message channel ring buffer on cleanup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const baseTime = new Date("2026-10-01T00:00:00Z").getTime()
    vi.setSystemTime(baseTime)

    const {
      getCausalChannelMessages,
      getThreadSummary,
      openDatabase,
      saveContextMessage,
      saveThreadSummary,
    } = await import("../../src/background/context-store")

    // Seed an old thread message + summary at day 0
    await saveContextMessage(
      makeMessage({
        conversationId: "C_OLD",
        messageId: "1700000001.000100",
        timestamp: "1700000001.000100",
        threadRootTs: "1700000001.000100",
        sourceText: "Expired thread root",
      }),
    )
    await saveThreadSummary({
      threadKey: "T1:C_OLD:1700000001.000100",
      summary: "Old summary",
      sourceFingerprint: "fp",
      updatedAt: baseTime,
    })

    // Advance 31 days (> 30d retention) and seed 155 messages in C_ACTIVE
    const activeTime = baseTime + 31 * 24 * 60 * 60 * 1000
    vi.setSystemTime(activeTime)
    for (let i = 1; i <= 155; i += 1) {
      const ts = `1700100${String(i).padStart(3, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          conversationId: "C_ACTIVE",
          messageId: ts,
          timestamp: ts,
          sourceText: `Active ${i}`,
        }),
      )
    }
    // Advance past 10m cleanup cooldown so the next write runs cleanup with >150 messages present
    vi.setSystemTime(activeTime + 11 * 60 * 1000)
    await saveContextMessage(
      makeMessage({
        conversationId: "C_ACTIVE",
        messageId: "1700100156.000100",
        timestamp: "1700100156.000100",
        sourceText: "Active 156",
      }),
    )

    // Allow background cleanupInactiveContext to finish
    await new Promise((resolve) => setTimeout(resolve, 50))

    await expect(getThreadSummary("T1:C_OLD:1700000001.000100")).resolves.toBeUndefined()
    const remaining = await getCausalChannelMessages(
      makeMessage({
        conversationId: "C_ACTIVE",
        messageId: "1700100999.000100",
        timestamp: "1700100999.000100",
        sourceText: "Target",
      }),
    )
    expect(remaining).toHaveLength(150)
    expect(remaining[0]?.sourceText).toBe("Active 7")

    // Verify openDatabase resets cached connection on versionchange
    const db = await openDatabase()
    db.onversionchange?.(new Event("versionchange") as IDBVersionChangeEvent)
    const db2 = await openDatabase()
    expect(db2).not.toBe(db)
    db2.close()
  })
})
