/** Personal notification preferences, push enrollment, and device management. */

import { useState } from 'react';
import type { Route } from './+types/notification-preferences';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Checkbox } from '@spareparts/ui/components/ui/checkbox';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';

import { MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { MerchantButton } from '../components/page/merchant-button';
import { getMerchantRouteMeta } from '../lib/navigation';
import { normalizeEthiopianPhone } from '@spareparts/contracts/checkout';
import { formatDateTime } from '../lib/format';
import {
  useDeletePushSubscriptionMutation,
  useEnrollPushSubscriptionMutation,
  useNotificationPreferencesQuery,
  usePushSubscriptionsQuery,
  usePushVapidKeyQuery,
  useUpdateNotificationPreferencesMutation,
} from '../lib/notifications';
import { currentBrowserPushEndpoint, detectPushSupport, enrollBrowserPush } from '../lib/push';
import { toast } from 'sonner';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('notification-preferences');
}

export default function NotificationPreferencesRoute() {
  const preferences = useNotificationPreferencesQuery();
  const subscriptions = usePushSubscriptionsQuery();
  const vapidKey = usePushVapidKeyQuery();
  const updatePreferences = useUpdateNotificationPreferencesMutation();
  const enroll = useEnrollPushSubscriptionMutation();
  const removeSubscription = useDeletePushSubscriptionMutation();
  const [enrolling, setEnrolling] = useState(false);
  const [browserEndpoint, setBrowserEndpoint] = useState<string | null>(null);

  const support = typeof window === 'undefined' ? 'unsupported-browser' : detectPushSupport();
  if (typeof window !== 'undefined' && browserEndpoint === null) {
    void currentBrowserPushEndpoint().then((endpoint) => {
      if (endpoint) setBrowserEndpoint(endpoint);
    });
  }

  async function enrollThisDevice() {
    if (!vapidKey.data?.publicKey || enrolling) return;
    setEnrolling(true);
    try {
      const result = await enrollBrowserPush({ vapidPublicKey: vapidKey.data.publicKey });
      if (result.kind === 'permission-denied') {
        toast.error('Notification permission is blocked', {
          description:
            'Open your browser or device notification settings for this app and allow notifications, then try again.',
        });
        return;
      }
      if (result.kind === 'permission-dismissed') {
        toast.info('Permission request dismissed', {
          description: 'Notifications stay off until you allow them.',
        });
        return;
      }
      if (result.kind !== 'enrolled') {
        toast.error('This device could not be enrolled', {
          description: 'Try again, or use a different browser if the problem continues.',
        });
        return;
      }
      await enroll.mutateAsync({
        endpoint: result.enrollment.endpoint,
        keys: result.enrollment.keys,
        expirationTime: result.enrollment.expirationTime,
      });
      setBrowserEndpoint(result.enrollment.endpoint);
      toast.success('This device now receives order alerts');
    } catch {
      toast.error('Enrollment failed', {
        description: 'The subscription could not be saved. Check your connection and try again.',
      });
    } finally {
      setEnrolling(false);
    }
  }

  const prefs = preferences.data;

  return (
    <MerchantPage width="narrow">
      <MerchantPageHeader
        title="Notification preferences"
        description="Choose how order alerts reach you. In-app notification history always records every alert even when interruptions are off."
      />

      <MerchantSection
        title="Alerts on this device"
        description="Push notifications are opt-in per device. They never include buyer names, phone numbers, or order details on the lock screen."
      >
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Device enrollment</CardTitle>
            <CardDescription>
              {support === 'ios-requires-installation'
                ? 'On iPhone, install LeMekina to your Home Screen first: open the Share menu in Safari and choose Add to Home Screen. Then open the installed app and return here.'
                : support === 'supported'
                  ? 'Enroll each device you use. Shared devices follow the most recently enrolled account.'
                  : support === 'insecure-context'
                    ? 'Device alerts need a secure (HTTPS) connection, and this app is open over plain HTTP. Alerts still arrive in notification history here; device alerts turn on automatically when the app is served over HTTPS.'
                    : 'This browser does not support push notifications. In-app notification history still records every alert.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!vapidKey.data?.enabled && vapidKey.isSuccess ? (
              <p className="text-xs text-muted-foreground">
                Push notifications are not configured on this deployment. Ask your platform
                administrator. In-app history still records every alert.
              </p>
            ) : null}
            {support === 'supported' && vapidKey.data?.enabled ? (
              <MerchantButton
                type="button"
                onClick={() => void enrollThisDevice()}
                disabled={enrolling || enroll.isPending}
              >
                {enrolling || enroll.isPending ? 'Enrolling…' : 'Enable alerts on this device'}
              </MerchantButton>
            ) : null}
            {browserEndpoint ? (
              <p className="text-xs text-muted-foreground">
                This browser holds an active subscription slot.
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Your enrolled devices</CardTitle>
            <CardDescription>
              Remove devices you no longer use. Devices whose push endpoint expires are disabled
              automatically and can be removed safely.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {(subscriptions.data?.items ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">No devices enrolled yet.</p>
            ) : (
              <ul className="space-y-2">
                {(subscriptions.data?.items ?? []).map((device) => (
                  <li
                    key={device.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">
                        {device.deviceLabel ?? 'Enrolled device'}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Added{' '}
                        <time dateTime={device.createdAt}>{formatDateTime(device.createdAt)}</time>
                        {device.lastUsedAt
                          ? ` · last alert ${formatDateTime(device.lastUsedAt)}`
                          : ''}
                      </div>
                    </div>
                    {device.disabledAt ? (
                      <Badge variant="warning">Expired</Badge>
                    ) : (
                      <Badge variant="success">Active</Badge>
                    )}
                    <MerchantButton
                      type="button"
                      variant="outline"
                      disabled={removeSubscription.isPending}
                      onClick={() => removeSubscription.mutate(device.id)}
                    >
                      Remove
                    </MerchantButton>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </MerchantSection>

      <MerchantSection
        title="Interruption preferences"
        description="Operational order alerts always reach your in-app history. These settings control interruptions only."
      >
        <Card>
          <CardContent className="space-y-4 py-4">
            {prefs ? (
              <>
                <PreferenceToggle
                  label="Push notifications"
                  description="Device alerts for new orders that need confirmation."
                  checked={prefs.pushEnabled}
                  disabled={updatePreferences.isPending}
                  onChange={(checked) => updatePreferences.mutate({ pushEnabled: checked })}
                />
                <PreferenceToggle
                  label="Reminder alerts"
                  description="A reminder when an order still needs action after a few minutes."
                  checked={prefs.remindersEnabled}
                  disabled={updatePreferences.isPending}
                  onChange={(checked) => updatePreferences.mutate({ remindersEnabled: checked })}
                />
                <PreferenceToggle
                  label="Escalation alerts"
                  description="Urgent alerts when an order has waited too long without action."
                  checked={prefs.escalationEnabled}
                  disabled={updatePreferences.isPending}
                  onChange={(checked) => updatePreferences.mutate({ escalationEnabled: checked })}
                />
                <SmsFallbackEditor
                  enabled={prefs.smsFallbackEnabled}
                  phone={prefs.smsPhone}
                  pending={updatePreferences.isPending}
                  onSave={(input) => updatePreferences.mutate(input)}
                />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Loading preferences…</p>
            )}
          </CardContent>
        </Card>
      </MerchantSection>
    </MerchantPage>
  );
}

function PreferenceToggle(input: {
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Field orientation="horizontal" className="min-h-11 items-start">
      <Checkbox
        checked={input.checked}
        disabled={input.disabled}
        onCheckedChange={(checked) => input.onChange(checked === true)}
        className="mt-0.5"
      />
      <FieldContent>
        <FieldLabel className="text-sm font-medium text-foreground">{input.label}</FieldLabel>
        <FieldDescription className="text-xs leading-5">{input.description}</FieldDescription>
      </FieldContent>
    </Field>
  );
}

function SmsFallbackEditor(input: {
  enabled: boolean;
  phone: string | null;
  pending: boolean;
  onSave: (update: { smsFallbackEnabled?: boolean; smsPhone?: string | null }) => void;
}) {
  const [phone, setPhone] = useState(input.phone ?? '');
  const normalized = normalizeEthiopianPhone(phone);
  const valid = normalized !== undefined;

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="text-sm font-medium">Text message alerts</div>
      <p className="text-xs leading-5 text-muted-foreground">
        Receive a text message if an important order remains unanswered. Standard messaging costs
        may apply in the future; usage is capped per store per day.
      </p>
      <label className="block">
        <span className="text-xs font-medium text-muted-foreground">Mobile number</span>
        <Input
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="0911 234 567"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          className="mt-1 min-h-11"
        />
      </label>
      {phone.trim().length > 0 && !valid ? (
        <p className="text-xs text-muted-foreground">
          Enter an Ethiopian mobile number, for example 0911 234 567.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <MerchantButton
          type="button"
          variant="outline"
          disabled={input.pending || !valid}
          onClick={() =>
            input.onSave({ smsFallbackEnabled: true, smsPhone: normalized ?? null })
          }
        >
          Enable text alerts
        </MerchantButton>
        {input.enabled ? (
          <MerchantButton
            type="button"
            variant="ghost"
            disabled={input.pending}
            onClick={() => input.onSave({ smsFallbackEnabled: false })}
          >
            Disable
          </MerchantButton>
        ) : null}
        {input.enabled ? <Badge variant="success">Enabled</Badge> : null}
      </div>
    </div>
  );
}
