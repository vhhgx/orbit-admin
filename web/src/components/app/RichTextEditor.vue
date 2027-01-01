<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { EditorContent, Node, mergeAttributes, useEditor } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { Bold, ImagePlus, Italic, List, ListOrdered, LoaderCircle, Quote, Redo2, Undo2 } from 'lucide-vue-next'
import { Button } from '@/components/ui'
import { apiBody, http } from '@/lib/http'
import { useToastStore } from '@/stores/toast'

// starter-kit 不含 Image 扩展，这里用 @tiptap/vue-3 转出口的 Node 定义一个最小图片节点，支持 <img src> 的插入与回显
const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  addAttributes: () => ({ src: { default: null }, alt: { default: null } }),
  parseHTML: () => [{ tag: 'img[src]' }],
  renderHTML: ({ HTMLAttributes }) => ['img', mergeAttributes(HTMLAttributes)],
})

const MAX_IMAGE_SIZE = 5 * 1024 * 1024

const toast = useToastStore()
const model = defineModel<string>({ default: '' })
const editor = useEditor({
  content: model.value,
  extensions: [StarterKit, ImageNode],
  editorProps: { attributes: { class: 'min-h-52 px-4 py-3 text-sm leading-7 outline-none' } },
  onUpdate: ({ editor: instance }) => { model.value = instance.getHTML() },
})

const imageInput = ref<HTMLInputElement | null>(null)
const uploadingImage = ref(false)

function pickImage() {
  imageInput.value?.click()
}

async function onPickImage(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) { toast.show('仅支持选择图片文件', 'warning'); return }
  if (file.size > MAX_IMAGE_SIZE) { toast.show('图片大小不能超过 5MB', 'warning'); return }
  uploadingImage.value = true
  try {
    const data = new FormData()
    data.append('file', file)
    const body = await apiBody<{ url?: string; fileName?: string }>({ url: '/common/upload', method: 'POST', data, headers: { 'Content-Type': 'multipart/form-data' } })
    const src = body.fileName ? `${http.defaults.baseURL}${body.fileName}` : body.url
    if (!src) throw new Error('上传响应缺少文件地址')
    editor.value?.chain().focus().insertContent({ type: 'image', attrs: { src, alt: file.name } }).run()
    toast.show('图片已插入', 'success')
  } catch (reason) {
    toast.show('图片上传失败', 'error', reason instanceof Error ? reason.message : undefined)
  } finally {
    uploadingImage.value = false
  }
}

watch(model, (value) => {
  if (editor.value && editor.value.getHTML() !== value) editor.value.commands.setContent(value || '', { emitUpdate: false })
})
onBeforeUnmount(() => editor.value?.destroy())
</script>

<template>
  <div class="overflow-hidden rounded-md border border-input bg-card focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1">
    <div v-if="editor" class="flex flex-wrap gap-1 border-b border-border bg-muted/45 p-2">
      <Button size="icon" variant="ghost" :class="editor.isActive('bold') ? 'size-8 bg-foreground text-background hover:bg-foreground' : 'size-8'" title="加粗" @click="editor.chain().focus().toggleBold().run()"><Bold /></Button>
      <Button size="icon" variant="ghost" :class="editor.isActive('italic') ? 'size-8 bg-foreground text-background hover:bg-foreground' : 'size-8'" title="斜体" @click="editor.chain().focus().toggleItalic().run()"><Italic /></Button>
      <Button size="icon" variant="ghost" :class="editor.isActive('bulletList') ? 'size-8 bg-foreground text-background hover:bg-foreground' : 'size-8'" title="无序列表" @click="editor.chain().focus().toggleBulletList().run()"><List /></Button>
      <Button size="icon" variant="ghost" :class="editor.isActive('orderedList') ? 'size-8 bg-foreground text-background hover:bg-foreground' : 'size-8'" title="有序列表" @click="editor.chain().focus().toggleOrderedList().run()"><ListOrdered /></Button>
      <Button size="icon" variant="ghost" :class="editor.isActive('blockquote') ? 'size-8 bg-foreground text-background hover:bg-foreground' : 'size-8'" title="引用" @click="editor.chain().focus().toggleBlockquote().run()"><Quote /></Button>
      <span class="mx-1 w-px bg-border" />
      <Button size="icon" variant="ghost" class="size-8" title="插入图片" :disabled="uploadingImage" @click="pickImage">
        <LoaderCircle v-if="uploadingImage" class="animate-spin" />
        <ImagePlus v-else />
      </Button>
      <input ref="imageInput" type="file" accept="image/*" class="hidden" @change="onPickImage" />
      <span class="mx-1 w-px bg-border" />
      <Button size="icon" variant="ghost" class="size-8" title="撤销" :disabled="!editor.can().chain().focus().undo().run()" @click="editor.chain().focus().undo().run()"><Undo2 /></Button>
      <Button size="icon" variant="ghost" class="size-8" title="重做" :disabled="!editor.can().chain().focus().redo().run()" @click="editor.chain().focus().redo().run()"><Redo2 /></Button>
    </div>
    <EditorContent :editor="editor" class="rich-editor" />
  </div>
</template>

<style lang="scss">
.rich-editor {
  .tiptap > * + * { margin-top: .6rem; }
  .tiptap ul { list-style: disc; padding-left: 1.4rem; }
  .tiptap ol { list-style: decimal; padding-left: 1.4rem; }
  .tiptap blockquote { border-left: 3px solid var(--primary); color: var(--muted-foreground); padding-left: 1rem; }
  .tiptap img { border-radius: .375rem; max-width: 100%; }
  .tiptap p.is-editor-empty:first-child::before { color: var(--muted-foreground); content: '输入公告正文…'; float: left; height: 0; pointer-events: none; }
}
</style>
