# Device workspaces and location access

On a new browser, choose Management, Checkout, Price Tags, or Price checker, then sign in with a manager account that has `devices.manage`. A device cookie remembers the workspace for one year. This identifies a browser profile, not immutable hardware: clearing cookies requires a manager to connect it again. Staff without device-management permission cannot enroll a fresh browser.

For Checkout, the initial email/password connects the device only. Cashiers still unlock it with their own employee code/PIN or existing employee QR flow. Switching environments remains a management operation; an open cashier shift must be closed before switching a checkout device. A new installation's initial store-creation screen remains available.

## Location rules

Migration `0073_device_location.sql` preserves existing devices with `location_mode = 'none'`. Managers can enable rules gradually in **Devices → Manage device → Location access**. New browser devices save their first accurate location automatically with a 250 metre radius.

Available rules:

- No location restriction.
- First connection location, with a configurable radius (50–5,000 metres). Managers can capture a replacement point. **Use current location** always refers to the manager's current browser, even when editing another device.
- Allowed store locations: any of the store's named places configured on the Devices page. Each has its own coordinates and radius. Places belong to a single store. The final place cannot be removed while an active device uses this rule.

The browser must have location permission and use HTTPS (localhost is suitable for development). Location services may use GPS, Wi-Fi, or other sources; some computers cannot provide a sufficiently accurate location. Maximum accepted uncertainty is 100 metres and half the selected radius. The distance to the centre plus reported uncertainty must fit within the allowed radius. Widen a radius only to reflect a legitimate allowed area.

The client checks location on entry, on focus, and every 30 seconds while working, reusing coordinates for up to 20 seconds for ordinary requests. The server requires a reported position no more than 90 seconds old and checks protected API requests independently of the interface. Missing, inaccurate, stale, or outside positions prevent the operation. A blocked screen supports a fresh location retry without losing the device registration. Management sessions are checked even when the device cookie is absent. Account authentication and per-action permissions still apply.

Only the saved device origin and named allowed places are stored. Ordinary location readings are not kept as a movement history. Audit entries record rule changes; a manually changed origin is included in the device-update audit. Exported store data includes configured places. Imported historical devices are inactive and their location rules are reset; the importing owner's current device retains its own location rule.

## Limits and recovery

Browser coordinates can be spoofed. This is an additional access restriction, not proof of physical presence or a replacement for device credentials and employee permissions. HTTPS, permission requirements, and location availability follow the browser's [Geolocation API](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API).

A manager who leaves an allowed area must return there or use another authorized management device to change the rule. Do not remove the last accessible management device's allowed area without planning recovery. No new unauthenticated recovery endpoint is introduced.

The existing isolated native desktop prototype (`ELIZA_DESKTOP=true`, validated loopback-only configuration) retains offline operation without browser geolocation. Customer App service-to-service integration and the separately paired phone-scanner flow retain their own authentication and do not enroll new platform workspaces.

## Deployment and verification

Run the normal database migrations before starting the updated API. No existing products, sales, shifts, employees, or device credentials are removed. No new environment variable or external mapping provider is needed.

Tests cover first-connection enrollment, all four workspaces, PIN unlock, location freshness/accuracy/boundaries, API denial before shift creation, session-only and mixed-case requests, legacy unrestricted devices, permission checks, version conflicts, and cross-store isolation. Browser tests cover first connection, reload, moving outside/returning, manager place configuration, mobile layout, and Russian labels. Existing integration fixtures simulate the location header a browser sends; production has no test bypass.
