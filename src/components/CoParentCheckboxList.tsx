import {
  formatContactDisplayName,
  type CoParentPartnerCandidate,
} from '../core';

interface CoParentCheckboxListProps {
  candidates: readonly CoParentPartnerCandidate[];
  uncheckedPartnerIds: ReadonlySet<string>;
  homonymLabelsById?: ReadonlyMap<string, string>;
  onTogglePartner: (partnerId: string) => void;
}

export function CoParentCheckboxList({
  candidates,
  uncheckedPartnerIds,
  homonymLabelsById,
  onTogglePartner,
}: CoParentCheckboxListProps) {
  if (candidates.length === 0) {
    return null;
  }

  return (
    <div className="coparent-options" role="group" aria-label="Vincular también con pareja">
      {candidates.map((candidate) => {
        const partnerName = formatContactDisplayName(candidate.partner, homonymLabelsById);
        const isChecked = !uncheckedPartnerIds.has(candidate.partnerId);
        return (
          <label key={candidate.partnerId} className="coparent-checkbox-row">
            <input
              type="checkbox"
              checked={isChecked}
              onChange={() => onTogglePartner(candidate.partnerId)}
            />
            <span>También vincular con {partnerName}</span>
          </label>
        );
      })}
    </div>
  );
}
