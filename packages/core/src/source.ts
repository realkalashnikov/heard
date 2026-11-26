export interface MusicSource<Track> {
  read(track: Track): Promise<ArrayBuffer>;
}

export const localFiles: MusicSource<Blob> = {
  read: (file) => file.arrayBuffer(),
};
