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
    const afterSentinel = await getThreadContext(second, "Vietnamese")
    expect(afterSentinel[0]?.translatedText).toBeUndefined()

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
    const { getThreadSummary, buildThreadContextPlan } =
      await import("../../src/background/context-store")
    expect((await getThreadSummary("T1:C1:1700000000.000100"))?.summary).toBe("Summary")
    await clearThreadSummaries()
    await expect(getThreadSummary("T1:C1:1700000000.000100")).resolves.toBeUndefined()

    await clearContextStore()
    const clearedPlan = await buildThreadContextPlan(
      makeMessage({
        messageId: "1700000050.000200",
        timestamp: "1700000050.000200",
        threadRootTs: "1700000000.000100",
      }),
      vi.fn(async () => ""),
    )
    expect(clearedPlan.recentMessages).toHaveLength(0)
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

  it("caps oversized summaries to 2000 chars on save/read and logs background summary refresh errors", async () => {
    const { buildThreadContextPlan, getThreadSummary, saveContextMessage, saveThreadSummary } =
      await import("../../src/background/context-store")
    const { getLogs } = await import("../../src/background/log-store")
    const { MAX_SUMMARY_CHARS } = await import("../../src/shared/types")

    const oversized = "S".repeat(MAX_SUMMARY_CHARS + 500)
    await saveThreadSummary({
      threadKey: "T1:C_CAP:1700000000.000100",
      scopeType: "thread",
      summary: oversized,
      sourceFingerprint: "fp-cap",
      updatedAt: Date.now(),
    })
    const storedSummary = await getThreadSummary("T1:C_CAP:1700000000.000100")
    expect(storedSummary?.summary).toHaveLength(MAX_SUMMARY_CHARS)

    for (let i = 0; i <= 10; i += 1) {
      const ts = `17000050${String(i).padStart(2, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          conversationId: "C_SUM_ERR",
          messageId: ts,
          timestamp: ts,
          threadRootTs: "1700005000.000100",
          messageKind: i === 0 ? "channel" : "thread-reply",
          sourceText: `Msg ${i}`,
        }),
      )
    }

    const failingSummarize = vi
      .fn()
      .mockRejectedValueOnce(new Error("Summary API failed sk-secret"))
    await buildThreadContextPlan(
      makeMessage({
        conversationId: "C_SUM_ERR",
        messageId: "1700005099.000100",
        timestamp: "1700005099.000100",
        threadRootTs: "1700005000.000100",
        messageKind: "thread-reply",
        sourceText: "Target",
      }),
      failingSummarize,
      "Vietnamese",
    )

    await new Promise((resolve) => setTimeout(resolve, 20))
    const logs = await getLogs()
    expect(logs[0]).toMatchObject({
      level: "error",
      scope: "summary",
      message: "Background thread summary refresh failed",
      details: {
        scopeType: "thread",
        stage: "summary-refresh",
        errorName: "Error",
      },
    })
  })

  it("prevents in-flight summary refreshes from resurrecting summaries after clearThreadSummaries", async () => {
    const { buildThreadContextPlan, clearThreadSummaries, getThreadSummary, saveContextMessage } =
      await import("../../src/background/context-store")

    for (let i = 0; i <= 10; i += 1) {
      const ts = `17000060${String(i).padStart(2, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          conversationId: "C_EPOCH",
          messageId: ts,
          timestamp: ts,
          threadRootTs: "1700006000.000100",
          messageKind: i === 0 ? "channel" : "thread-reply",
          sourceText: `Msg ${i}`,
        }),
      )
    }

    let resolveSummary!: (value: string) => void
    const pendingSummarize = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveSummary = resolve
        }),
    )

    await buildThreadContextPlan(
      makeMessage({
        conversationId: "C_EPOCH",
        messageId: "1700006099.000100",
        timestamp: "1700006099.000100",
        threadRootTs: "1700006000.000100",
        messageKind: "thread-reply",
        sourceText: "Target",
      }),
      pendingSummarize,
      "Vietnamese",
    )
    expect(pendingSummarize).toHaveBeenCalledTimes(1)

    await clearThreadSummaries()
    resolveSummary("Stale summary after clear")
    await new Promise((resolve) => setTimeout(resolve, 20))

    await expect(getThreadSummary("T1:C_EPOCH:1700006000.000100")).resolves.toBeUndefined()
  })

  it("exposes context key helpers, enforces bilingual window, 6h hard cap, causal thread filtering, and channel bridge boundaries", async () => {
    const {
      buildThreadContextPlan,
      getContextChannelKey,
      getContextThreadKey,
      inspectThreadContextByUrl,
      saveContextMessage,
      toContextMessages,
    } = await import("../../src/background/context-store")

    const root = makeMessage({
      conversationId: "C_EDGE",
      messageId: "1700010000.000100",
      timestamp: "1700010000.000100",
      threadRootTs: "1700010000.000100",
      sourceText: "Root message",
    })
    expect(getContextThreadKey(root)).toBe("T1:C_EDGE:1700010000.000100")
    expect(getContextChannelKey(root)).toBe("channel:T1:C_EDGE")
    expect(getContextChannelKey(makeMessage({ conversationId: undefined }))).toBeUndefined()
    expect(getContextThreadKey(makeMessage({ threadRootTs: undefined }))).toBeUndefined()

    const converted = toContextMessages(
      [
        {
          ...makeMessage({
            conversationId: "C_EDGE",
            messageId: "1",
            timestamp: "1700010000.000100",
            sourceText: "Hello",
          }),
          id: "1",
          channelKey: "channel:T1:C_EDGE",
          timestampValue: 1700010000.0001,
          translatedText: "Xin chào",
          translatedLanguage: "vietnamese",
          observedAt: Date.now(),
        },
      ],
      "Japanese",
    )
    expect(converted[0]?.translatedText).toBeUndefined()

    // Channel bridge: include recent channel message within 30m before root, exclude older (>30m)
    await saveContextMessage(
      makeMessage({
        conversationId: "C_BRIDGE",
        messageId: "1700010000.000100",
        timestamp: "1700010000.000100",
        sourceText: "Too old channel message",
      }),
    )
    await saveContextMessage(
      makeMessage({
        conversationId: "C_BRIDGE",
        messageId: "1700012500.000100",
        timestamp: "1700012500.000100",
        sourceText: "Recent channel bridge",
      }),
    )
    const bridgeRoot = makeMessage({
      conversationId: "C_BRIDGE",
      messageId: "1700013000.000100",
      timestamp: "1700013000.000100",
      threadRootTs: "1700013000.000100",
      sourceText: "Thread start",
    })
    await saveContextMessage(bridgeRoot)
    const reply1 = makeMessage({
      conversationId: "C_BRIDGE",
      messageId: "1700013010.000100",
      timestamp: "1700013010.000100",
      threadRootTs: "1700013000.000100",
      messageKind: "thread-reply",
      sourceText: "First reply",
    })
    const futureReply = makeMessage({
      conversationId: "C_BRIDGE",
      messageId: "1700013020.000100",
      timestamp: "1700013020.000100",
      threadRootTs: "1700013000.000100",
      messageKind: "thread-reply",
      sourceText: "Future reply",
    })
    await saveContextMessage(reply1)
    await saveContextMessage(futureReply)

    const bridgePlan = await buildThreadContextPlan(
      reply1,
      vi.fn(async () => ""),
      "Vietnamese",
    )
    expect(bridgePlan.channelBridgeMessages?.map((m) => m.sourceText)).toEqual([
      "Recent channel bridge",
    ])
    // Future reply must be excluded from causal context of reply1
    expect(bridgePlan.recentMessages.map((m) => m.sourceText)).not.toContain("Future reply")

    // 6-hour hard session window on continuous hourly chain
    const baseSec = 1700020000
    for (let h = 0; h <= 8; h += 1) {
      await saveContextMessage(
        makeMessage({
          conversationId: "C_6H",
          messageId: `${baseSec + h * 3600}.000100`,
          timestamp: `${baseSec + h * 3600}.000100`,
          sourceText: `Hour ${h}`,
        }),
      )
    }
    const hour8Plan = await buildThreadContextPlan(
      makeMessage({
        conversationId: "C_6H",
        messageId: `${baseSec + 8 * 3600}.000100`,
        timestamp: `${baseSec + 8 * 3600}.000100`,
        sourceText: "Hour 8",
      }),
      vi.fn(async () => ""),
    )
    expect(hour8Plan.recentMessages.map((m) => m.sourceText)).not.toContain("Hour 0")
    expect(hour8Plan.recentMessages.map((m) => m.sourceText)).toContain("Hour 7")

    // Bilingual window keeps translations only for root + last 3 recent messages
    const bilingualRootTs = "1700060000.000100"
    for (let i = 0; i < 6; i += 1) {
      await saveContextMessage(
        makeMessage({
          conversationId: "C_BILING",
          messageId: `${1700060000 + i * 10}.000100`,
          timestamp: `${1700060000 + i * 10}.000100`,
          threadRootTs: bilingualRootTs,
          messageKind: i === 0 ? "channel" : "thread-reply",
          sourceText: `Biling ${i}`,
        }),
        { translation: `Dịch ${i}`, targetLanguage: "Vietnamese" },
      )
    }
    const bilingPlan = await buildThreadContextPlan(
      makeMessage({
        conversationId: "C_BILING",
        messageId: "1700060100.000100",
        timestamp: "1700060100.000100",
        threadRootTs: bilingualRootTs,
        messageKind: "thread-reply",
        sourceText: "Target",
      }),
      vi.fn(async () => ""),
      "Vietnamese",
    )
    expect(bilingPlan.rootMessage?.translatedText).toBe("Dịch 0")
    expect(
      bilingPlan.recentMessages.find((m) => m.sourceText === "Biling 1")?.translatedText,
    ).toBeUndefined()
    expect(bilingPlan.recentMessages.find((m) => m.sourceText === "Biling 5")?.translatedText).toBe(
      "Dịch 5",
    )

    // inspectThreadContextByUrl handles missing conversationId and channel-only URL
    const emptyInspect = await inspectThreadContextByUrl("https://example.com/not-slack")
    expect(emptyInspect.context).toEqual([])
    const channelInspect = await inspectThreadContextByUrl(
      `https://workspace.slack.com/archives/C_6H/p${baseSec + 8 * 3600}000100`,
    )
    expect(channelInspect.context.length).toBeGreaterThan(0)
    expect(channelInspect.threadRootTs).toBeUndefined()
  })

  it("inserts missing messages on translation save, skips unchanged writes, handles rootless threads, skips unchanged summary fingerprints, and caps summary input at 24", async () => {
    const {
      buildThreadContextPlan,
      getThreadContext,
      saveContextMessage,
      saveContextMessageTranslation,
    } = await import("../../src/background/context-store")

    // saveContextMessageTranslation inserts when no prior record exists and skips identical updates
    const brandNew = makeMessage({
      conversationId: "C_NEW_TR",
      messageId: "1700070000.000100",
      timestamp: "1700070000.000100",
      sourceText: "Inserted via translation",
    })
    await saveContextMessageTranslation(brandNew, "Đã chèn", "Vietnamese")
    await saveContextMessageTranslation(brandNew, "Đã chèn", "Vietnamese")
    const afterInsert = await getThreadContext(
      makeMessage({
        conversationId: "C_NEW_TR",
        messageId: "1700070010.000100",
        timestamp: "1700070010.000100",
      }),
      "Vietnamese",
    )
    expect(afterInsert[0]?.translatedText).toBe("Đã chèn")

    // Rootless thread (root message never observed in DOM) + >24 older messages caps summary input & skips unchanged fingerprint
    const rootTs = "1700080000.000100"
    for (let i = 1; i <= 36; i += 1) {
      await saveContextMessage(
        makeMessage({
          conversationId: "C_ROOTLESS",
          messageId: `${1700080000 + i * 10}.000100`,
          timestamp: `${1700080000 + i * 10}.000100`,
          threadRootTs: rootTs,
          messageKind: "thread-reply",
          sourceText: `Reply ${i}`,
        }),
      )
    }

    const summarize = vi.fn(async (messages: Array<{ sourceText: string }>) => {
      expect(messages.length).toBeLessThanOrEqual(24)
      return "Capped summary"
    })
    const target = makeMessage({
      conversationId: "C_ROOTLESS",
      messageId: "1700081000.000100",
      timestamp: "1700081000.000100",
      threadRootTs: rootTs,
      messageKind: "thread-reply",
      sourceText: "Latest reply",
    })

    const plan1 = await buildThreadContextPlan(target, summarize, "Vietnamese")
    expect(plan1.rootMessage).toBeUndefined()
    expect(plan1.channelBridgeMessages).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(summarize).toHaveBeenCalledTimes(1)

    // Same older message set -> unchanged sourceFingerprint skips re-summarizing
    await buildThreadContextPlan(target, summarize, "Vietnamese")
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(summarize).toHaveBeenCalledTimes(1)

    // Target with no conversationId or invalid timestamp returns empty context cleanly
    const noConvPlan = await buildThreadContextPlan(
      makeMessage({ conversationId: undefined, messageId: "invalid-id", timestamp: undefined }),
      vi.fn(async () => ""),
    )
    expect(noConvPlan.recentMessages).toEqual([])
  })

  it("aborts in-flight summary refreshes via AbortSignal on abortAllSummaryRefreshes and clearContextStore", async () => {
    const {
      abortAllSummaryRefreshes,
      buildThreadContextPlan,
      getThreadSummary,
      saveContextMessage,
    } = await import("../../src/background/context-store")
    const { getLogs } = await import("../../src/background/log-store")

    for (let i = 0; i <= 10; i += 1) {
      const ts = `17000900${String(i).padStart(2, "0")}.000100`
      await saveContextMessage(
        makeMessage({
          conversationId: "C_ABORT_SUM",
          messageId: ts,
          timestamp: ts,
          threadRootTs: "1700090000.000100",
          messageKind: i === 0 ? "channel" : "thread-reply",
          sourceText: `Msg ${i}`,
        }),
      )
    }

    let observedSignal: AbortSignal | undefined
    const summarizeWithSignal = vi.fn(
      (_messages: unknown, opts?: { signal?: AbortSignal }) =>
        new Promise<string>((_resolve, reject) => {
          observedSignal = opts?.signal
          opts?.signal?.addEventListener("abort", () => reject(opts.signal?.reason))
        }),
    )

    await buildThreadContextPlan(
      makeMessage({
        conversationId: "C_ABORT_SUM",
        messageId: "1700090099.000100",
        timestamp: "1700090099.000100",
        threadRootTs: "1700090000.000100",
        messageKind: "thread-reply",
        sourceText: "Target",
      }),
      summarizeWithSignal,
      "Vietnamese",
    )

    expect(observedSignal).toBeDefined()
    expect(observedSignal?.aborted).toBe(false)
    abortAllSummaryRefreshes("Slacktor is disabled.")
    expect(observedSignal?.aborted).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 20))
    await expect(getThreadSummary("T1:C_ABORT_SUM:1700090000.000100")).resolves.toBeUndefined()
    const logs = await getLogs()
    expect(logs.some((entry) => entry.details?.stage === "summary-refresh")).toBe(false)
  })
})
