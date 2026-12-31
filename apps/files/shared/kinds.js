const KINDS = {
  image: 'png jpg jpeg gif webp avif bmp ico svg heic heif tif tiff arw cr2 cr3 nef nrw dng raf orf rw2 pef srw',
  video: 'mp4 m4v mov webm mkv ogv avi',
  audio: 'mp3 wav m4a aac ogg oga flac opus',
  pdf: 'pdf',
  document: 'docx pptx xlsx xlsm doc rtf odt',
  table: 'csv tsv',
  design: 'ahsch ahpcb ahcase',
  note: 'md markdown mdx txt'
}
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, names]) => names.split(' ').map(name => [name, kind])))

export const fileKind = path => KIND_OF.get(/\.([^./]+)$/.exec(path)?.[1].toLowerCase()) || 'other'
