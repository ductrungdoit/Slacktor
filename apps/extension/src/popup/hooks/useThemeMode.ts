import { useCallback, useEffect, useState } from "react"

import {
  applyThemeMode,
  loadThemeMode,
  readCachedThemeMode,
  saveThemeMode,
  type ThemeMode,
  watchSystemColorScheme,
} from "../lib/theme-mode"

export function useThemeMode() {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(readCachedThemeMode)

  const setThemeMode = useCallback(async (mode: ThemeMode): Promise<void> => {
    setThemeModeState(mode)
    applyThemeMode(mode)
    await saveThemeMode(mode)
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadThemeMode()
      .then((mode) => {
        if (cancelled) return
        setThemeModeState(mode)
        applyThemeMode(mode)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (themeMode !== "system") return
    return watchSystemColorScheme(() => applyThemeMode("system"))
  }, [themeMode])

  return { themeMode, setThemeMode }
}
