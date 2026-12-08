# Device workspaces and location access

On a new browser, choose Management, Checkout, Price Tags, or Price checker, then sign in with a manager account that has `devices.manage`. A device cookie remembers the workspace for one year. This identifies a browser profile, not immutable hardware: clearing cookies requires a manager to connect it again. Staff without device-management permission cannot enroll a fresh browser.

For Checkout, the initial email/password connects the device only. Cashiers still unlock it with their own employee code/PIN or existing employee QR flow. Switching environments remains a management operation; an open cashier shift must be closed before switching a checkout device. A new installation's initial store-creation screen remains available.

## Location rules

**Temporarily paused:** geographic access checks default to off. The API returns `locationRequired: false`, skips location checks on sign-in and protected requests, and connects new devices without requiring GPS. Existing location rules and map configuration remain saved. Set the server variable `DEVICE_LOCATION_ENFORCEMENT=true` and restart the API to resume enforcement; devices connected during the pause have no origin rule until configured by a manager (the shop-wide policy still applies when resumed). The rules below describe enforcement when enabled.

### Shop-wide rule

In **Devices → Allowed store locations**, add a point using latitude and longitude (or Use current location), choose its radius, then select **Restrict all shop access**. One point is sufficient for a single shop; multiple places are supported. Enabling requires `devices.manage`, a current policy version and an accurate current position inside an approved area, to avoid locking the manager out accidentally.

Migration `0075_store_location_policy.sql` defaults this setting to off. Once enabled it applies to every employee workspace, including management and all existing/future checkout devices. It takes precedence over individual device rules. A device set to No location restriction cannot bypass it. Email/password login checks the shop rule after validating the account and before creating either a device or session. PIN/employee QR unlock and protected API requests enforce it as well, including session-only requests without a device cookie. New browser profiles do not get an exception. A location change is checked against the current saved policy before enrollment can finish, even if enrollment waited for a manager's edit.

The policy is versioned and audited. The last allowed place cannot be removed while it is enabled. Disabling it requires an authorized manager who is currently in an allowed area; it is not an outside-area recovery bypass. Editing places can immediately block this browser too. After disabling, the prior individual device rules apply again. Other shops are unaffected. Importing store data preserves the target shop's access policy instead of copying the source policy and unexpectedly blocking the importing owner; the named places are still included in the data file.

### Choosing a point on the map

The Add/Edit location dialog includes a Leaflet map with OpenStreetMap tiles. Click the map, drag the marker, or use **Use map centre** to populate latitude/longitude automatically. The circle previews the allowed radius in metres. Changing coordinates manually or using the existing current-location button updates the same marker and circle. Save applies the chosen coordinates through the existing validated location API; Cancel leaves the saved rule unchanged. Selecting a point does not change the browser's actual GPS reading or bypass the rule that enabling shop-wide restrictions requires being inside an approved area.

The map is also available when setting an individual device's origin. Map code loads only when a picker is opened. Tiles require internet access; if they fail, manual coordinates and current location remain available. No map API key is needed. Attribution is visible, browser caching is retained, and tile image requests use an origin-only referrer policy. The API CSP permits only the specific tile host for these images, without allowing external map scripts. See the [Leaflet reference](https://leafletjs.com/reference-1.9.4.html) and [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/).

### Individual device rules

Migration `0073_device_location.sql` preserves existing devices with `location_mode = 'none'`. Managers can enable rules gradually in **Devices → Manage device → Location access**. New browser devices save their first accurate location automatically with a 250 metre radius.

Available rules:

- No location restriction.
- First connection location, with a configurable radius (50–5,000 metres). Managers can capture a replacement point. **Use current location** always refers to the manager's current browser, even when editing another device.
- Allowed store locations: any of the store's named places configured on the Devices page. Each has its own coordinates and radius. Places belong to a single store. The final place cannot be removed while an active device uses this rule.

The browser must have location permission and use HTTPS (localhost is suitable for development). Location services may use GPS, Wi-Fi, or other sources; some computers cannot provide a sufficiently accurate location. Maximum accepted uncertainty is 100 metres and half the selected radius. The distance to the centre plus reported uncertainty must fit within the allowed radius. Widen a radius only to reflect a legitimate allowed area.

The client checks location on entry, on focus, and every 30 seconds while working, reusing coordinates for up to 20 seconds for ordinary requests. The server requires a reported position no more than 90 seconds old and checks protected API requests independently of the interface. Missing, inaccurate, stale, or outside positions prevent the operation. A blocked screen supports a fresh location retry without losing the device registration. Management sessions are checked even when the device cookie is absent. Account authentication and per-action permissions still apply.

Only the saved device origin and named allowed places are stored. Ordinary location readings are not kept as a movement history. Audit entries record rule changes; a manually changed origin is included in the device-update audit. Exported store data includes configured places. Imported historical devices are inactive and their location rules are reset; the importing owner's current device and the target shop retain their own access policies.

## Limits and recovery

Browser coordinates can be spoofed. This is an additional access restriction, not proof of physical presence or a replacement for device credentials and employee permissions. HTTPS, permission requirements, and location availability follow the browser's [Geolocation API](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API).

A manager who leaves an allowed area must return there or use another authorized management device to change the rule. Do not remove the last accessible management device's allowed area without planning recovery. No new unauthenticated recovery endpoint is introduced.

The existing isolated native desktop prototype (`ELIZA_DESKTOP=true`, validated loopback-only configuration) retains offline operation without browser geolocation when the shop-wide rule is off. A shop-wide rule has no desktop bypass; if enabled it still requires a precise position and may be unusable on a device without geolocation support. Customer App service-to-service integration and the separately paired phone-scanner flow retain their own authentication and do not enroll new platform workspaces.

## Deployment and verification

Run the normal database migrations before starting the updated API. No existing products, sales, shifts, employees, or device credentials are removed. No new environment variable or external mapping provider is needed.

Tests cover first-connection enrollment, all four workspaces, PIN unlock, location freshness/accuracy/boundaries, API denial before shift creation, session-only and mixed-case requests, legacy unrestricted devices, permission checks, version conflicts, and cross-store isolation. Browser tests cover first connection, reload, moving outside/returning, manager place configuration, mobile layout, and Russian labels. Existing integration fixtures simulate the location header a browser sends; production has no test bypass.
