import { Eye, EyeOff, Loader2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { UseFormReturn } from "react-hook-form"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { useProviderSettings } from "@/hooks/useProviderSettings"
import { toast } from "@/hooks/useToast"

import { LANGUAGE_OPTIONS } from "../../shared/languages"
import {
  hasControlCharacters,
  type ProviderSettings,
  validateProviderBaseUrl,
} from "../../shared/settings"

export const providerSettingsSchema = z.object({
  baseUrl: z
    .string()
    .trim()
    .min(1, "AI endpoint is required.")
    .superRefine((v, ctx) => {
      const validation = validateProviderBaseUrl(v)
      if (!validation.ok) {
        ctx.addIssue({ code: "custom", message: validation.error })
      }
    }),
  model: z
    .string()
    .trim()
    .min(1, "Model name is required.")
    .max(256, "Model name cannot exceed 256 characters.")
    .refine((v) => !hasControlCharacters(v), "Model name contains invalid control characters."),
  apiKey: z
    .string()
    .trim()
    .min(1, "API key is required.")
    .max(512, "API key cannot exceed 512 characters.")
    .refine((v) => !hasControlCharacters(v), "API key contains invalid control characters."),
  targetLanguage: z.string().trim().min(1, "Target language is required."),
  customPrompt: z.string().trim().max(2000, "Max 2 000 characters."),
})

export type ProviderFormValues = z.infer<typeof providerSettingsSchema>

export function toProviderFormValues(settings: ProviderSettings): ProviderFormValues {
  return {
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiKey: settings.apiKey,
    targetLanguage: settings.targetLanguage,
    customPrompt: settings.customPrompt ?? "",
  }
}

const CARD_TITLE_CLASS = "text-muted-foreground text-[13px] font-semibold tracking-wide uppercase"

type ProviderSettingsPanelProps = {
  form: UseFormReturn<ProviderFormValues>
  provider: ReturnType<typeof useProviderSettings>
  onSaved?: (settings: ProviderSettings) => void
}

export function ProviderSettingsPanel({ form, provider, onSaved }: ProviderSettingsPanelProps) {
  const [apiKeyVisible, setApiKeyVisible] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const initializedRef = useRef(false)

  const { saved, loaded, save, testProvider } = provider

  const showError = (error: unknown, fallback: string) =>
    toast.error(error instanceof Error ? error.message : fallback)

  const handleSave = form.handleSubmit(async (values) => {
    setSaving(true)
    try {
      const savedSettings = await save(values)
      onSaved?.(savedSettings)
      form.reset(toProviderFormValues(savedSettings))
      toast.success("Provider settings saved.")
    } catch (error) {
      showError(error, "Could not save provider settings or endpoint permission was denied.")
    } finally {
      setSaving(false)
    }
  })

  const handleTest = async () => {
    const valid = await form.trigger(["baseUrl", "model", "apiKey"], { shouldFocus: true })
    if (!valid) return
    setTesting(true)
    try {
      await testProvider(form.getValues())
      toast.success(
        form.formState.isDirty
          ? "Provider test succeeded. Save settings to apply changes."
          : "Provider test succeeded.",
      )
    } catch (error) {
      showError(error, "Provider test failed.")
    } finally {
      setTesting(false)
    }
  }

  useEffect(() => {
    if (!loaded || initializedRef.current) return
    initializedRef.current = true
    form.reset(toProviderFormValues(saved))
  }, [form, loaded, saved])

  return (
    <Form {...form}>
      <form onSubmit={(e) => void handleSave(e)} noValidate>
        <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
          <Card>
            <CardHeader className="px-4">
              <CardTitle className={CARD_TITLE_CLASS}>Connection</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 px-4">
              <FormField
                control={form.control}
                name="baseUrl"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>AI endpoint</FormLabel>
                    <FormControl>
                      <Input {...field} type="url" placeholder="https://api.example.com/v1" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="model"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Model</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="gpt-4o-mini" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="apiKey"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>API key</FormLabel>
                    <div className="flex gap-1.5">
                      <FormControl>
                        <Input
                          {...field}
                          type={apiKeyVisible ? "text" : "password"}
                          placeholder="sk-..."
                        />
                      </FormControl>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={apiKeyVisible ? "Hide API key" : "Show API key"}
                            onClick={() => setApiKeyVisible((v) => !v)}
                          >
                            {apiKeyVisible ? <EyeOff /> : <Eye />}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {apiKeyVisible ? "Hide API key" : "Show API key"}
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <Button
                type="button"
                variant="outline"
                disabled={testing}
                onClick={() => void handleTest()}
              >
                {testing ? <Loader2 className="animate-spin" /> : null}
                Test provider
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="px-4">
              <CardTitle className={CARD_TITLE_CLASS}>Translation</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 px-4">
              <FormField
                control={form.control}
                name="targetLanguage"
                render={({ field }) => {
                  const hasCustomLanguage =
                    Boolean(field.value.trim()) &&
                    !LANGUAGE_OPTIONS.some((option) => option.value === field.value)
                  const languageOptions = hasCustomLanguage
                    ? [{ value: field.value, label: field.value }, ...LANGUAGE_OPTIONS]
                    : LANGUAGE_OPTIONS
                  return (
                    <FormItem>
                      <FormLabel htmlFor="target-language">Translate to</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <FormControl>
                          <SelectTrigger ref={field.ref} id="target-language" className="w-full">
                            <SelectValue placeholder="Select language" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {languageOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )
                }}
              />

              <FormField
                control={form.control}
                name="customPrompt"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Custom translation instructions</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        rows={3}
                        maxLength={2000}
                        placeholder="Example: Keep product names in English and use our team's terminology."
                      />
                    </FormControl>
                    <FormDescription>
                      Optional. Applied in addition to Slacktor's required translation and output
                      rules.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </CardContent>
          </Card>

          <div className="bg-background sticky bottom-0 z-10 -mx-4 -mb-4 border-t px-4 py-3">
            <Button type="submit" className="w-full" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              Save provider settings
            </Button>
          </div>
        </div>
      </form>
    </Form>
  )
}
