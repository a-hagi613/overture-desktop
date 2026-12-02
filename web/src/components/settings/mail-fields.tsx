import { copy } from "../../lib/copy.ts";
import { Input } from "../ui/input.tsx";

/** The three fields a person fills to connect a mailbox, and the guide that explains the app password. */
export interface MailFieldsValue {
  host: string;
  user: string;
  appPassword: string;
}

/**
 * The mailbox credential fields (`docs/SPEC.md` §12). Presentational: the section owns the request, so this file
 * only renders the labels, help text and the provider guide.
 *
 * @param props The current values and the change handler.
 * @param props.value The three field values.
 * @param props.onChange Called with the whole value after one field changes.
 * @returns The labelled fields and the guide.
 */
export function MailFields({
  value,
  onChange,
}: {
  value: MailFieldsValue;
  onChange: (value: MailFieldsValue) => void;
}) {
  return (
    <>
      <div className="space-y-4">
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mail-host">
            {copy.settings.mailHostLabel}
          </label>
          <Input
            ariaDescribedBy="mail-host-help"
            autoComplete="off"
            id="mail-host"
            name="mail-host"
            onChange={(host) => onChange({ ...value, host })}
            value={value.host}
          />
          <p className="text-xs text-muted-foreground" id="mail-host-help">
            {copy.settings.mailHostHelp}
          </p>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mail-user">
            {copy.settings.mailUserLabel}
          </label>
          <Input
            ariaDescribedBy="mail-user-help"
            autoComplete="email"
            id="mail-user"
            name="mail-user"
            onChange={(user) => onChange({ ...value, user })}
            type="email"
            value={value.user}
          />
          <p className="text-xs text-muted-foreground" id="mail-user-help">
            {copy.settings.mailUserHelp}
          </p>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mail-password">
            {copy.settings.mailPasswordLabel}
          </label>
          <Input
            ariaDescribedBy="mail-password-help"
            autoComplete="off"
            id="mail-password"
            name="mail-app-password"
            onChange={(appPassword) => onChange({ ...value, appPassword })}
            type="password"
            value={value.appPassword}
          />
          <p className="text-xs text-muted-foreground" id="mail-password-help">
            {copy.settings.mailPasswordHelp}
          </p>
        </div>
      </div>

      <details className="rounded-lg border border-border p-3">
        <summary className="text-sm font-medium">
          {copy.settings.mailGuideHeading}
        </summary>
        <ol className="mt-2 space-y-1 text-sm text-muted-foreground">
          <li>{copy.settings.mailGuideGmail}</li>
          <li>{copy.settings.mailGuideOutlook}</li>
          <li>{copy.settings.mailGuideIcloud}</li>
        </ol>
      </details>
    </>
  );
}
