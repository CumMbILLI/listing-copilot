import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getShopSettings, saveShopSettings } from "../lib/settings.server";
import { getClaudeConfig } from "../lib/ai/config.server";
import { MODEL_OPTIONS, modelLabel } from "../lib/ai/models";
import {
  BANNED_WORDS_MAX,
  LANGUAGE_OPTIONS,
  LENGTH_OPTIONS,
  TONE_OPTIONS,
  parseSettingsForm,
} from "../lib/settings";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const settings = await getShopSettings(session.shop);
  const row = await db.shopSettings.findUnique({
    where: { shop: session.shop },
    select: { updatedAt: true },
  });
  const config = getClaudeConfig();
  return {
    settings,
    version: row?.updatedAt.toISOString() ?? "default",
    serverModel: config.model,
    testMode: config.mock,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const result = parseSettingsForm(await request.formData());
  if (!result.ok) return { ok: false as const, errors: result.errors };

  await saveShopSettings(session.shop, result.settings);
  return { ok: true as const, savedAt: Date.now() };
};

export default function SettingsPage() {
  const { settings, version, serverModel, testMode } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const errors = actionData && !actionData.ok ? actionData.errors : {};
  const saving = navigation.state === "submitting";

  useEffect(() => {
    if (actionData?.ok) shopify.toast.show("Settings saved");
  }, [actionData, shopify]);

  return (
    // Remount the form after each save so its default values (what the
    // save bar compares against) match the stored settings.
    <form
      key={version}
      data-save-bar
      data-discard-confirmation
      onSubmit={(event) => {
        event.preventDefault();
        submit(event.currentTarget, { method: "post" });
      }}
    >
      <s-page heading="Settings" inlineSize="small">
        {testMode && (
          <s-banner tone="info" heading="Test mode is on">
            CLAUDE_MOCK=1 is set on the server: drafts are placeholder text and Claude isn&apos;t
            called, whatever model you choose here. Remove it from .env to use Claude.
          </s-banner>
        )}

        <s-section heading="AI model">
          <s-choice-list label="Model used for generation" name="model" error={errors.model}>
            <s-choice value="default" defaultSelected={settings.model === "default"}>
              Server default ({modelLabel(serverModel)})
              <s-text slot="details">Set by CLAUDE_MODEL in the server&apos;s .env.</s-text>
            </s-choice>
            {MODEL_OPTIONS.map((m) => (
              <s-choice key={m.id} value={m.id} defaultSelected={m.id === settings.model}>
                {m.label}
                <s-text slot="details">{m.details}</s-text>
              </s-choice>
            ))}
          </s-choice-list>
        </s-section>

        <s-section heading="Language">
          <s-select
            label="Language of generated text"
            name="language"
            error={errors.language}
            details="“Same as the product title” works well for stores that sell in one language."
          >
            {LANGUAGE_OPTIONS.map((o) => (
              <s-option key={o.value} value={o.value} defaultSelected={o.value === settings.language}>
                {o.label}
              </s-option>
            ))}
          </s-select>
        </s-section>

        <s-section heading="Style">
          <s-stack direction="block" gap="base">
            <s-choice-list label="Tone" name="tone" error={errors.tone}>
              {TONE_OPTIONS.map((o) => (
                <s-choice key={o.value} value={o.value} defaultSelected={o.value === settings.tone}>
                  {o.label}
                  <s-text slot="details">{o.details}</s-text>
                </s-choice>
              ))}
            </s-choice-list>

            <s-select label="Description length" name="length" error={errors.length}>
              {LENGTH_OPTIONS.map((o) => (
                <s-option key={o.value} value={o.value} defaultSelected={o.value === settings.length}>
                  {o.label}
                </s-option>
              ))}
            </s-select>
          </s-stack>
        </s-section>

        <s-section heading="Blocked words">
          <s-text-area
            label="Words and phrases Claude must not use"
            name="bannedWords"
            rows={5}
            defaultValue={settings.bannedWords.join("\n")}
            error={errors.bannedWords}
            details={`One per line or comma-separated, up to ${BANNED_WORDS_MAX}. Generated text that still contains them is flagged before you save.`}
          ></s-text-area>
        </s-section>

        <s-stack direction="inline" justifyContent="end">
          <s-button type="submit" variant="primary" loading={saving}>
            Save
          </s-button>
        </s-stack>
      </s-page>
    </form>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
