"use client"

import { THEME, type Theme } from "@acme/shared/constants/enums"
import { Button } from "@acme/ui/components/button"
import { Label } from "@acme/ui/components/label"
import { RadioGroup, RadioGroupItem } from "@acme/ui/components/radio-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@acme/ui/components/select"
import { useId, useMemo, useState } from "react"

import {
  fieldHintId,
  SettingsField,
  SettingsSection,
} from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"

import {
  BROWSER_TIME_ZONE,
  preferencesPatch,
  type PreferencesValues,
  timeZoneLabel,
} from "../account-form"

const THEME_LABEL: Record<Theme, string> = {
  system: "Match this device",
  light: "Light",
  dark: "Dark",
}

/**
 * Account → Preferences (scope 01, 16): the time zone this account's pages
 * show times in, and the theme. Both are saved to `user_preferences` and
 * read from the session envelope, so both follow the account to another
 * browser: the theme applies to this one when saved, and to the next one as
 * its shell mounts at sign-in (`SessionProvider`). The top bar's toggle and
 * `D` write the same theme. Each zone is offered with its offset from UTC
 * today, and "Browser default" names the zone it stands for once the browser
 * has said. A zone's name and offset wrap rather than clip: the trigger
 * grows a line, and the list is as wide as its longest zone, up to the
 * screen's width. Pure: the save is a callback.
 */
export function PreferencesForm({
  saved,
  timeZones,
  browserZone = null,
  status,
  failure,
  notice,
  onSubmit,
}: {
  saved: PreferencesValues
  /** The IANA zones to offer, `timeZoneOptions()`'s list. */
  timeZones: readonly string[]
  /** This browser's zone, which only the browser knows: null until it says. */
  browserZone?: string | null
  status: "idle" | "saving"
  failure: string | null
  notice: string | null
  onSubmit: (patch: ReturnType<typeof preferencesPatch>) => void
}) {
  const [values, setValues] = useState<PreferencesValues>(saved)
  const zoneId = useId()
  const saving = status === "saving"
  const patch = preferencesPatch(saved, values)
  const dirty = Object.keys(patch).length > 0
  // Four hundred-odd zones, each with today's offset: worked out once.
  const zones = useMemo(() => {
    const now = new Date()
    return [
      {
        value: BROWSER_TIME_ZONE,
        label: browserZone
          ? `Browser default (${timeZoneLabel(browserZone)})`
          : "Browser default",
      },
      ...timeZones.map((zone) => ({
        value: zone,
        label: timeZoneLabel(zone, now),
      })),
    ]
  }, [timeZones, browserZone])

  return (
    <form
      noValidate
      aria-busy={saving}
      onSubmit={(event) => {
        event.preventDefault()
        if (dirty && !saving) onSubmit(patch)
      }}
    >
      <SettingsSection
        title="Preferences"
        description="These follow you to every browser you use."
        footer={
          <>
            {notice && !dirty ? (
              <p
                role="status"
                className="mr-auto type-body text-muted-foreground"
              >
                {notice}
              </p>
            ) : null}
            <Button type="submit" size="sm" disabled={!dirty || saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </>
        }
      >
        {failure ? (
          <div className="pt-4">
            <FormFailure failure={failure} />
          </div>
        ) : null}
        <SettingsField
          label="Time zone"
          htmlFor={zoneId}
          description="Dates and times show in this zone."
        >
          <Select
            items={zones}
            value={values.timezone}
            onValueChange={(next) => {
              if (typeof next === "string") {
                setValues((current) => ({ ...current, timezone: next }))
              }
            }}
          >
            <SelectTrigger
              id={zoneId}
              aria-describedby={fieldHintId(zoneId)}
              className="w-full max-w-sm whitespace-normal data-[size=default]:h-auto data-[size=default]:min-h-8 *:data-[slot=select-value]:line-clamp-none"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              alignItemWithTrigger={false}
              className="max-h-80 w-auto max-w-[calc(100vw-2rem)] min-w-(--anchor-width)"
            >
              {zones.map((zone) => (
                <SelectItem key={zone.value} value={zone.value}>
                  <span className="whitespace-normal">{zone.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsField>
        <SettingsField
          label="Theme"
          description="Light, dark or match this device."
        >
          <RadioGroup
            aria-label="Theme"
            value={values.theme}
            onValueChange={(next) =>
              setValues((current) => ({ ...current, theme: next as Theme }))
            }
            className="flex flex-wrap gap-5"
          >
            {THEME.map((theme) => (
              <Label key={theme} className="font-normal">
                <RadioGroupItem value={theme} />
                {THEME_LABEL[theme]}
              </Label>
            ))}
          </RadioGroup>
        </SettingsField>
      </SettingsSection>
    </form>
  )
}
