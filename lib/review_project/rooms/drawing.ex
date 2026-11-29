defmodule ReviewProject.Rooms.Drawing do
  @moduledoc "Durable vector annotation. Media and rendered pixels are never stored."
  use Ecto.Schema

  @primary_key {:id, :binary_id, autogenerate: false}
  @foreign_key_type :binary_id
  schema "room_drawings" do
    belongs_to :room, ReviewProject.Rooms.Room
    field :epoch, Ecto.UUID
    field :source_id, :string
    field :position, :float
    field :frame_index, :integer
    field :geometry, :map
    field :elements, {:array, :map}, default: []
    field :edit_revision, :integer, default: 1
    timestamps(type: :utc_datetime_usec)
  end
end
