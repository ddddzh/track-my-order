export function OrderTitleText({
  title,
  className = '',
}: {
  title: string;
  className?: string;
}) {
  const parts = title.split(/\s*\|\s*/);
  if (parts.length <= 1) {
    return <span className={className}>{title}</span>;
  }

  return (
    <span className={className}>
      <span className="font-bold text-[#1C1C1E]">{parts[0]}</span>
      {parts.slice(1).map((segment, idx) => (
        <span key={idx} className="font-medium text-[#3A3A3C]">
          <span className="mx-1.5 font-normal text-[#C7C7CC]">|</span>
          {segment}
        </span>
      ))}
    </span>
  );
}
