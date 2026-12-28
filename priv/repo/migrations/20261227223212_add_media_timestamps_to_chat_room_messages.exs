defmodule ReviewProject.Repo.Migrations.AddMediaTimestampsToChatRoomMessages do
  use Ecto.Migration

  def change do
    alter table(:chat_room_messages) do
      add :media_epoch, :binary_id
      add :media_video_id, :string
      add :media_position, :float
      add :media_frame_index, :integer
    end

    create constraint(:chat_room_messages, :chat_room_messages_media,
             check: """
             (media_epoch IS NULL AND media_video_id IS NULL AND media_position IS NULL
               AND media_frame_index IS NULL)
             OR (kind = 'user' AND media_epoch IS NOT NULL AND media_video_id IS NOT NULL
               AND media_position IS NOT NULL AND media_position >= 0
               AND (media_frame_index IS NULL OR media_frame_index >= 0))
             """
           )
  end
end
