defmodule ReviewProject.Repo.Migrations.AddRoomDrawings do
  use Ecto.Migration

  def change do
    create table(:room_drawings, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :room_id, references(:rooms, type: :binary_id, on_delete: :delete_all), null: false
      add :epoch, :binary_id, null: false
      add :source_id, :string, null: false
      add :position, :float, null: false
      add :frame_index, :integer
      add :geometry, :map, null: false
      add :elements, {:array, :map}, null: false, default: []
      add :edit_revision, :integer, null: false, default: 1
      timestamps(type: :utc_datetime_usec)
    end

    create index(:room_drawings, [:room_id])
    create unique_index(:room_drawings, [:room_id, :id])

    create table(:room_drawing_commits, primary_key: false) do
      add :id, :binary_id, primary_key: true

      add :drawing_id, references(:room_drawings, type: :binary_id, on_delete: :delete_all),
        null: false

      add :edit_revision, :integer, null: false
    end

    alter table(:chat_room_messages) do
      add :kind, :string, null: false, default: "user"

      add :drawing_id,
          references(:room_drawings,
            type: :binary_id,
            with: [room_id: :room_id],
            on_delete: :delete_all
          )
    end

    create unique_index(:chat_room_messages, [:drawing_id])

    create constraint(:chat_room_messages, :chat_room_messages_kind,
             check:
               "(kind = 'user' AND drawing_id IS NULL) OR (kind = 'drawing' AND drawing_id IS NOT NULL AND sender_seat_id IS NULL AND sender_display_name = 'Drawing Bot')"
           )
  end
end
