-- Explicit migration after 001; application startup never executes DDL.
CREATE TABLE course_package_references (
  owner_id VARCHAR(200) NOT NULL,
  operation_id VARCHAR(200) NOT NULL,
  package_id BIGINT NOT NULL REFERENCES course_packages(id),
  state VARCHAR(16) NOT NULL CHECK (state IN ('reserved', 'confirmed', 'released')),
  release_reason VARCHAR(32) CHECK (release_reason IN ('bind_rolled_back', 'unbind_committed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_id, operation_id),
  CHECK ((state = 'released') = (release_reason IS NOT NULL))
);
CREATE INDEX course_package_references_active ON course_package_references(package_id, state);
