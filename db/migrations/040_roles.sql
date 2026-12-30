-- 040: roles kept in the database, so the owner can create a role (e.g. "Marketing"), tick what it may open, and
-- give it to a login. users.role holds the role's key. The five built-in roles start with exactly the access they
-- had in code (lib/auth.js), so nobody's access changes. Owner (everything) and Reseller (scoped to one reseller in
-- the queries) are fixed; the others can be edited but not deleted.
-- Marketing › Settings "Who can see Marketing" becomes a permission on each role (marketing:read).

CREATE TABLE roles (
  key          TEXT PRIMARY KEY,                 -- what users.role holds; never changes
  name         TEXT NOT NULL,
  description  TEXT,
  permissions  TEXT[] NOT NULL DEFAULT '{}',     -- e.g. {marketing:read}; '*' = everything (owner only)
  is_system    BOOLEAN NOT NULL DEFAULT false,   -- built in: can't be deleted
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX roles_name_key ON roles (lower(name));
CREATE TRIGGER roles_touch BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

INSERT INTO roles (key, name, description, permissions, is_system) VALUES
  ('owner', 'Owner', 'Everything, including users, roles and commission rates', '{*}', true),
  ('manager', 'Manager', 'Orders (incl. delete), customers, catalogue, inventory, reseller prices and statements, revenue',
   '{orders:read,orders:write,orders:delete,customers:read,customers:write,customers:merge,products:read,catalog:write,fc:read,fc:money,fc:write,dashboard:money,inventory:read,inventory:write}', true),
  ('staff', 'Staff', 'Create and edit orders, record production and samples; reseller stock without money',
   '{orders:read,orders:write,customers:read,customers:write,products:read,fc:read,inventory:read,inventory:write}', true),
  ('finance', 'Finance Manager', 'The finance module only: books, reports, expenses, payroll. No orders or customers',
   '{finance:read,finance:write,finance:post,finance:close,finance:tax}', true),
  ('reseller', 'Reseller', 'Read-only view of their own reseller''s stock', '{fc:read,fc:money}', true);

-- Roles ticked under "Who can see Marketing" keep seeing it
UPDATE roles SET permissions = array_append(permissions, 'marketing:read')
WHERE key IN (SELECT jsonb_array_elements_text(settings->'viewerRoles') FROM meta_settings WHERE id = 1)
  AND NOT 'marketing:read' = ANY(permissions);
UPDATE meta_settings SET settings = settings - 'viewerRoles';

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_fkey FOREIGN KEY (role) REFERENCES roles(key);
