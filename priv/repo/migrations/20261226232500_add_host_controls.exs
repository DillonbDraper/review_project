defmodule ReviewProject.Repo.Migrations.AddHostControls do
  use Ecto.Migration

  def change do
    alter table(:rooms) do
      add :guest_permissions, :map, null: false, default: %{}
      add :guest_overrides, :map, null: false, default: %{}
    end

    alter table(:room_seats) do
      add :invitation_id, references(:room_invitations, type: :binary_id, on_delete: :nilify_all)
    end

    execute """
            UPDATE room_seats s SET invitation_id = i.id FROM room_invitations i
            WHERE s.room_id = i.room_id AND s.slot > 0 AND i.revoked_at IS NULL
            """,
            "SELECT 1"
  end
end
