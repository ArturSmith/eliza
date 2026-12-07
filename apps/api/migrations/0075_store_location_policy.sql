-- Store-wide policy is opt-in and also applies to future device enrollment.
ALTER TABLE stores ADD COLUMN location_required boolean NOT NULL DEFAULT false,
 ADD COLUMN location_policy_version integer NOT NULL DEFAULT 1 CHECK(location_policy_version>0);
