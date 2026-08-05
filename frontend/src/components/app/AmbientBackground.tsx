/** 环境背景:极淡的蓝色氛围光,缓慢漂浮,垫在内容之下,保持界面平面干净 */
export default function AmbientBackground() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="blob-drift absolute -top-40 left-1/2 size-[720px] rounded-full bg-primary/[0.045] blur-[140px]" />
      <div className="blob-drift-2 absolute -bottom-52 -right-32 size-[560px] rounded-full bg-blue-400/[0.045] blur-[140px]" />
    </div>
  )
}
