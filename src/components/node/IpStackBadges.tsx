// V4/V6 双栈标识：后端仅在登录态下发真实 ipv4/ipv6，前端只读"有没有"来亮对应标签，
// 不渲染 IP 本身。采用低噪中性微胶囊，避免与业务标签及主题语义色抢戏。
export function IpStackBadges({
  ipv4,
  ipv6,
}: {
  ipv4?: string | null;
  ipv6?: string | null;
}) {
  if (!ipv4 && !ipv6) return null;
  return (
    <>
      {ipv4 ? <span className="ip-stack-badge">V4</span> : null}
      {ipv6 ? <span className="ip-stack-badge">V6</span> : null}
    </>
  );
}
