"""Add device registry, session-device relation and login throttling events."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0004_auth_devices_login_limits"
down_revision = "0003_roles_permissions"
branch_labels = None
depends_on = None
SCHEMA = "auth_v2"


def upgrade() -> None:
    op.create_table(
        "user_devices",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_ip", sa.String(64), nullable=True),
        sa.Column("last_country", sa.String(2), nullable=True),
        sa.Column("user_agent", sa.String(512), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], [f"{SCHEMA}.users.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("token_hash", name="uq_auth_v2_devices_token_hash"),
        schema=SCHEMA,
    )
    op.create_index("ix_auth_v2_devices_user_id", "user_devices", ["user_id"], schema=SCHEMA)
    op.create_index("ix_auth_v2_devices_last_seen_at", "user_devices", ["last_seen_at"], schema=SCHEMA)
    op.add_column("user_sessions", sa.Column("device_id", postgresql.UUID(as_uuid=True), nullable=True), schema=SCHEMA)
    op.create_foreign_key(
        "fk_auth_v2_sessions_device_id", "user_sessions", "user_devices",
        ["device_id"], ["id"], source_schema=SCHEMA, referent_schema=SCHEMA, ondelete="SET NULL",
    )
    op.create_index("ix_auth_v2_sessions_device_id", "user_sessions", ["device_id"], schema=SCHEMA)

    # Preserve existing active sessions as one legacy device per account. This
    # avoids logging everyone out while ensuring old sessions count toward the
    # three-device limit and can be revoked from the device-management screen.
    op.execute(
        sa.text(
            """
            WITH legacy_devices AS (
                INSERT INTO auth_v2.user_devices
                    (id, user_id, token_hash, name, created_at, last_seen_at)
                SELECT
                    gen_random_uuid(),
                    user_id,
                    md5(random()::text || clock_timestamp()::text)
                        || md5(random()::text || clock_timestamp()::text),
                    'Dispositivo anterior (sin identificar)',
                    min(created_at),
                    max(last_seen_at)
                FROM auth_v2.user_sessions
                WHERE revoked_at IS NULL AND expires_at > now()
                GROUP BY user_id
                RETURNING id, user_id
            )
            UPDATE auth_v2.user_sessions AS sessions
            SET device_id = legacy_devices.id
            FROM legacy_devices
            WHERE sessions.user_id = legacy_devices.user_id
              AND sessions.revoked_at IS NULL
              AND sessions.expires_at > now()
            """
        )
    )

    op.create_table(
        "login_attempts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("email_hash", sa.String(64), nullable=False),
        sa.Column("ip_hash", sa.String(64), nullable=True),
        sa.Column("attempted_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        schema=SCHEMA,
    )
    op.create_index(
        "ix_auth_v2_login_attempts_email_time", "login_attempts",
        ["email_hash", "attempted_at"], schema=SCHEMA,
    )
    op.create_index(
        "ix_auth_v2_login_attempts_ip_time", "login_attempts",
        ["ip_hash", "attempted_at"], schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_index("ix_auth_v2_login_attempts_ip_time", table_name="login_attempts", schema=SCHEMA)
    op.drop_index("ix_auth_v2_login_attempts_email_time", table_name="login_attempts", schema=SCHEMA)
    op.drop_table("login_attempts", schema=SCHEMA)
    op.drop_index("ix_auth_v2_sessions_device_id", table_name="user_sessions", schema=SCHEMA)
    op.drop_constraint("fk_auth_v2_sessions_device_id", "user_sessions", schema=SCHEMA, type_="foreignkey")
    op.drop_column("user_sessions", "device_id", schema=SCHEMA)
    op.drop_index("ix_auth_v2_devices_last_seen_at", table_name="user_devices", schema=SCHEMA)
    op.drop_index("ix_auth_v2_devices_user_id", table_name="user_devices", schema=SCHEMA)
    op.drop_table("user_devices", schema=SCHEMA)
