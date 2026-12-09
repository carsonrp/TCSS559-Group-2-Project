INSERT INTO users_auth (email, password_hash, role)
VALUES (
  'admin@example.com',
  '$2b$12$lANTuf9Oz2VkwcmzkzsB9OtZ2cGXAN8qYfmVXxCyn1OEhO1k7sXeW',
  'admin'
)
ON CONFLICT (email) DO NOTHING;

-- Regular user: Calendar only. Insights, Ops and GraphiQL are admin-only.
INSERT INTO users_auth (email, password_hash, role)
VALUES (
  'user@example.com',
  '$2b$12$f4HJLlpwzISTfWYgpZ5Uy.IAgWWvLwiyhm2L.WZTO1ran7aGoqXHC',
  'user'
)
ON CONFLICT (email) DO NOTHING;
