-- Existing installations keep access until a manager explicitly enables a rule.
ALTER TABLE devices ADD COLUMN location_mode text NOT NULL DEFAULT 'none' CHECK(location_mode IN ('none','origin','places')),
 ADD COLUMN origin_latitude double precision CHECK(origin_latitude BETWEEN -90 AND 90),
 ADD COLUMN origin_longitude double precision CHECK(origin_longitude BETWEEN -180 AND 180),
 ADD COLUMN location_radius integer NOT NULL DEFAULT 250 CHECK(location_radius BETWEEN 50 AND 5000),
 ADD COLUMN location_version integer NOT NULL DEFAULT 1 CHECK(location_version>0);
ALTER TABLE devices ADD CONSTRAINT device_origin_pair CHECK((origin_latitude IS NULL)=(origin_longitude IS NULL));
ALTER TABLE devices ADD CONSTRAINT device_origin_required CHECK(location_mode<>'origin' OR origin_latitude IS NOT NULL);
CREATE TABLE device_locations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_id uuid NOT NULL REFERENCES stores(id),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
 longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
 radius integer NOT NULL DEFAULT 250 CHECK(radius BETWEEN 50 AND 5000),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,store_id),UNIQUE(store_id,name),
 FOREIGN KEY(created_by,store_id) REFERENCES employees(id,store_id)
);
