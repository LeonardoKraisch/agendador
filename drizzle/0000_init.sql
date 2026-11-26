-- Agendador v2: schema inicial.
-- Rode num banco NOVO (as tabelas da v1 têm nomes que colidem).

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE businesses (
  id          text PRIMARY KEY,
  profile     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  text NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  channel      text NOT NULL CONSTRAINT customers_channel_ck CHECK (channel IN ('web', 'telegram')),
  external_id  text NOT NULL,
  name         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX customers_identity_uq ON customers (business_id, channel, external_id);

CREATE TABLE conversations (
  customer_id  uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  state        jsonb NOT NULL,
  version      integer NOT NULL DEFAULT 0,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bookings (
  id               uuid PRIMARY KEY,
  business_id      text NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id      uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  service_id       text NOT NULL,
  professional_id  text NOT NULL,
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  blocked_until    timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'confirmed'
                   CONSTRAINT bookings_status_ck CHECK (status IN ('confirmed', 'cancelled')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_at     timestamptz,
  CONSTRAINT bookings_time_ck CHECK (starts_at < ends_at AND ends_at <= blocked_until),
  -- O coração da consistência: um profissional nunca tem dois agendamentos
  -- confirmados que se sobreponham, mesmo com pedidos simultâneos.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    business_id WITH =,
    professional_id WITH =,
    tstzrange(starts_at, blocked_until, '[)') WITH &&
  ) WHERE (status = 'confirmed')
);
CREATE INDEX bookings_customer_idx ON bookings (business_id, customer_id, starts_at);
CREATE INDEX bookings_day_idx ON bookings (business_id, starts_at);

CREATE TABLE processed_messages (
  business_id          text NOT NULL,
  channel              text NOT NULL,
  external_message_id  text NOT NULL,
  received_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, channel, external_message_id)
);

CREATE TABLE outbox_events (
  id            bigserial PRIMARY KEY,
  business_id   text NOT NULL,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  attempts      integer NOT NULL DEFAULT 0,
  last_error    text
);
CREATE INDEX outbox_pending_idx ON outbox_events (created_at) WHERE processed_at IS NULL;

CREATE TABLE rate_counters (
  key           text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
