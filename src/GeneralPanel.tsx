import {useState} from "react";
import {MonitorIcon, MoonIcon, SunIcon} from "lucide-react";
import {readTheme, saveTheme, type Theme} from "./theme";
import {Field, FieldContent, FieldDescription, FieldTitle} from "@/components/ui/field";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";

const themes = [
  {id: "light", label: "라이트", icon: SunIcon},
  {id: "system", label: "시스템", icon: MonitorIcon},
  {id: "dark", label: "다크", icon: MoonIcon},
] as const;

export function GeneralPanel() {
  const [theme, setTheme] = useState(readTheme);
  const change = (next: Theme) => { setTheme(next); saveTheme(next); };
  return (
    <Field orientation="horizontal">
      <FieldContent>
        <FieldTitle>화면 모드</FieldTitle>
        <FieldDescription>앱 화면에만 쓰입니다. 사이트 화면은 바뀌지 않습니다.</FieldDescription>
      </FieldContent>
      <ToggleGroup aria-label="화면 모드" variant="outline" size="sm" spacing={0} value={[theme]} onValueChange={([value]) => value && change(value as Theme)}>
        {themes.map(({id, label, icon: Icon}) => <ToggleGroupItem key={id} value={id}><Icon data-icon="inline-start" />{label}</ToggleGroupItem>)}
      </ToggleGroup>
    </Field>
  );
}
