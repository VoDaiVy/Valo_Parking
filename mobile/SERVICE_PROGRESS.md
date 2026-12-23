# Customer service progress notifications (Android APK)

Staff Start and Complete events update one native Android notification per service request, for the booking owner only. Its expanded view shows Requested → In service → Completed and an estimated completion time. The estimate never completes a service automatically. Tapping opens that booking, including after a cold start or login as its owner.

## Build and release

- Deploy the backend changes and build a new development/preview/production Android binary. Reloading JS or using Expo Go cannot install the native module.
- The local Expo module is in `modules/service-progress`; Expo autolinking includes it. `plugins/withServiceProgress` replaces Expo's Firebase receiver with a subclass that preserves all ordinary Expo messages and token events.
- `package.json` builds `expo-notifications` from source so its Gradle project is available to the native subclass, including on SDK versions that otherwise use precompiled Expo modules.
- Keep `google-services.json` available locally or via the EAS `GOOGLE_SERVICES_JSON` File variable. Configure matching FCM V1 credentials in EAS. Existing `app.config.js` handles the client config.
- On the customer device, log in and grant notification permission. The APK registers its native capability with its push token. Old binaries and iOS retain standard visible notifications.
- This is an expanded Android notification with a progress bar and three milestones, not Android 16 promoted Live Updates or an iOS Live Activity. Lock-screen content, expansion and dismissal follow device settings. Hidden sensitive content shows a generic message until unlocked.
- Push delivery is best effort; a force-stopped app, offline phone, disabled notification channel, or OEM battery controls can delay/prevent updates. The booking API remains the source of truth. Native progress is not yet rehydrated after reboot or a missed push.

## Device acceptance checks

1. Use different staff and customer accounts. Lock the customer phone, then start a service on web or staff mobile with a valid photo. Expand its notification: Requested is checked, In service is current, Completed is pending.
2. Tap it with the app foregrounded, backgrounded, and closed. Each must open the exact booking. Log out, tap a retained intent, then log in as its owner; the pending booking should open. Another account must not open that pending booking.
3. Complete the service. The same notification changes to Completed; no second progress notification is created and no timer marks completion early.
4. Start services for two bookings and ensure their notifications and tap targets stay separate. Deliver a duplicate start and then a late start after completion: neither may regress the notification.
5. Log out or switch to staff: active native progress notifications are cleared. Old customer pushes must not appear on the new account.
6. Verify a non-service notification still arrives and its tap navigation still works. Test denied permission, hidden lock-screen content and channel disabled.

Local tests: backend `node --test src/tests/serviceProgressPush.unit.test.js`; mobile `npm test -- --runInBand --runTestsByPath src/services/__tests__/serviceProgress.test.ts` and `npm run typecheck`.
