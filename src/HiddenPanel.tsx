import {SidePanel} from "./SidePanel";
import {rowLabel, type Row} from "./snapshot";
import {Button} from "@/components/ui/button";
import {Item, ItemActions, ItemContent, ItemGroup, ItemTitle} from "@/components/ui/item";

interface Props {
  rows: Row[];
  canShow: (row: Row) => boolean;
  onShow: (row: Row) => void;
  onClose: () => void;
}

/** 숨긴 블록은 화면에서 누를 수 없어 목록으로 연다. */
export function HiddenPanel({rows, canShow, onShow, onClose}: Props) {
  return (
    <SidePanel title="숨긴 블록" onClose={onClose}>
      <ItemGroup className="gap-2">
        {rows.map((row) => (
          <Item key={row.row_id} role="listitem" variant="outline">
            <ItemContent><ItemTitle>{rowLabel(row)}</ItemTitle></ItemContent>
            <ItemActions><Button size="sm" variant="outline" disabled={!canShow(row)} onClick={() => onShow(row)}>다시 보이기</Button></ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </SidePanel>
  );
}
