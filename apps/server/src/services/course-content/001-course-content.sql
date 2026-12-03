-- Explicit course-domain migration; apply after course-catalog DDL, never at startup.

CREATE TABLE content_entity_order (entity TEXT PRIMARY KEY, next_id BIGINT NOT NULL CHECK (next_id > 0), next_ordinal BIGINT NOT NULL CHECK (next_ordinal >= 0));

INSERT INTO content_entity_order VALUES ('actions', 1, 0);

CREATE TABLE actions (
  id BIGINT PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  source_ordinal BIGINT NOT NULL UNIQUE CHECK (source_ordinal >= 0),
  field_order JSONB NOT NULL CHECK (jsonb_typeof(field_order) = 'array'),
  null_arrays JSONB NOT NULL CHECK (jsonb_typeof(null_arrays) = 'array'),
  extensions_text TEXT NOT NULL,
  deleted_at TEXT NULL,
  name TEXT NULL,
  description TEXT NULL,
  author TEXT NULL,
  owner_username TEXT NULL,
  create_time TEXT NULL,
  update_time TEXT NULL,
  media_text TEXT NULL
);

CREATE TABLE action_packages (
  record_id BIGINT NOT NULL REFERENCES actions(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  package_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON action_packages (package_id);

CREATE TABLE action_type_links (
  record_id BIGINT NOT NULL REFERENCES actions(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  type_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON action_type_links (type_id);

CREATE TABLE action_course_tags (
  record_id BIGINT NOT NULL REFERENCES actions(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  tag TEXT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON action_course_tags (tag);

INSERT INTO content_entity_order VALUES ('actionTypes', 1, 0);

CREATE TABLE action_types (
  id BIGINT PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  source_ordinal BIGINT NOT NULL UNIQUE CHECK (source_ordinal >= 0),
  field_order JSONB NOT NULL CHECK (jsonb_typeof(field_order) = 'array'),
  null_arrays JSONB NOT NULL CHECK (jsonb_typeof(null_arrays) = 'array'),
  extensions_text TEXT NOT NULL,
  deleted_at TEXT NULL,
  name TEXT NULL
);

CREATE TABLE action_type_packages (
  record_id BIGINT NOT NULL REFERENCES action_types(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  package_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON action_type_packages (package_id);

INSERT INTO content_entity_order VALUES ('lessonTypes', 1, 0);

CREATE TABLE lesson_types (
  id BIGINT PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  source_ordinal BIGINT NOT NULL UNIQUE CHECK (source_ordinal >= 0),
  field_order JSONB NOT NULL CHECK (jsonb_typeof(field_order) = 'array'),
  null_arrays JSONB NOT NULL CHECK (jsonb_typeof(null_arrays) = 'array'),
  extensions_text TEXT NOT NULL,
  deleted_at TEXT NULL,
  name TEXT NULL
);

CREATE TABLE lesson_type_packages (
  record_id BIGINT NOT NULL REFERENCES lesson_types(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  package_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON lesson_type_packages (package_id);

INSERT INTO content_entity_order VALUES ('courses', 1, 0);

CREATE TABLE courses (
  id BIGINT PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  source_ordinal BIGINT NOT NULL UNIQUE CHECK (source_ordinal >= 0),
  field_order JSONB NOT NULL CHECK (jsonb_typeof(field_order) = 'array'),
  null_arrays JSONB NOT NULL CHECK (jsonb_typeof(null_arrays) = 'array'),
  extensions_text TEXT NOT NULL,
  deleted_at TEXT NULL,
  name TEXT NULL,
  creator TEXT NULL,
  author TEXT NULL,
  owner_username TEXT NULL,
  create_time TEXT NULL,
  update_time TEXT NULL,
  version TEXT NULL,
  description TEXT NULL,
  topic TEXT NULL,
  rotation_type TEXT NULL,
  owner_package_id BIGINT NULL,
  metadata_text TEXT NULL,
  station_rules_text TEXT NULL,
  summary_text TEXT NULL,
  logo_media_text TEXT NULL,
  script_revision BIGINT NULL
);

CREATE TABLE course_type_links (
  record_id BIGINT NOT NULL REFERENCES courses(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  type_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON course_type_links (type_id);

INSERT INTO content_entity_order VALUES ('templates', 1, 0);

CREATE TABLE templates (
  id BIGINT PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  source_ordinal BIGINT NOT NULL UNIQUE CHECK (source_ordinal >= 0),
  field_order JSONB NOT NULL CHECK (jsonb_typeof(field_order) = 'array'),
  null_arrays JSONB NOT NULL CHECK (jsonb_typeof(null_arrays) = 'array'),
  extensions_text TEXT NOT NULL,
  deleted_at TEXT NULL,
  name TEXT NULL,
  kind TEXT NULL,
  author TEXT NULL,
  owner_username TEXT NULL,
  create_time TEXT NULL,
  update_time TEXT NULL,
  course_name TEXT NULL,
  description TEXT NULL,
  topic TEXT NULL,
  rotation_type TEXT NULL,
  creator TEXT NULL,
  source_course_id BIGINT NULL,
  legacy_package_id BIGINT NULL,
  script_text TEXT NULL,
  section_text TEXT NULL,
  video_group_text TEXT NULL,
  metadata_text TEXT NULL,
  station_rules_text TEXT NULL,
  summary_text TEXT NULL,
  logo_media_text TEXT NULL
);

CREATE TABLE template_packages (
  record_id BIGINT NOT NULL REFERENCES templates(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  package_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON template_packages (package_id);

CREATE TABLE template_type_links (
  record_id BIGINT NOT NULL REFERENCES templates(id),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  type_id BIGINT NOT NULL,
  PRIMARY KEY(record_id, sort_order)
);

CREATE INDEX ON template_type_links (type_id);

CREATE TABLE course_script_revisions (course_id BIGINT NOT NULL REFERENCES courses(id), revision BIGINT NOT NULL, serialized_script TEXT NOT NULL, source_sha256 CHAR(64) NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(course_id,revision));

CREATE TABLE course_action_refs (course_id BIGINT NOT NULL REFERENCES courses(id), action_id TEXT NOT NULL, sort_order INTEGER NOT NULL, PRIMARY KEY(course_id, sort_order));

CREATE INDEX ON course_action_refs (action_id);

CREATE INDEX ON courses (owner_package_id);

CREATE INDEX ON templates (kind);

-- Target rows are tombstoned rather than removed. Imports must restore referenced
-- package/type rows first; missing targets fail instead of silently dropping edges.
ALTER TABLE action_packages ADD FOREIGN KEY (package_id) REFERENCES course_packages(id);
ALTER TABLE action_type_packages ADD FOREIGN KEY (package_id) REFERENCES course_packages(id);
ALTER TABLE lesson_type_packages ADD FOREIGN KEY (package_id) REFERENCES course_packages(id);
ALTER TABLE template_packages ADD FOREIGN KEY (package_id) REFERENCES course_packages(id);
ALTER TABLE action_type_links ADD FOREIGN KEY (type_id) REFERENCES action_types(id);
ALTER TABLE course_type_links ADD FOREIGN KEY (type_id) REFERENCES lesson_types(id);
ALTER TABLE template_type_links ADD FOREIGN KEY (type_id) REFERENCES lesson_types(id);

