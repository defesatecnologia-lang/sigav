import { VisuallyHidden } from "@mantine/core";
import Meta from "../components/Meta";
import useConfig from "../hooks/config.hook";

export default function Home() {
  const config = useConfig();

  return (
    <>
      <Meta title="Home" />
      {/* Título acessível fora da tela: a home é só a imagem, mas o documento
          precisa de um h1 (leitores de tela e estrutura da página). Ele não
          aparece visualmente — os testes E2E o usam como marcador de que a
          home carregou (loginAsAdmin em e2e/lib/helpers.ts). */}
      <VisuallyHidden component="h1">
        {config.get("general.appName")}
      </VisuallyHidden>
      {/* Imagem institucional em tela cheia: preenche toda a área entre o
          cabeçalho e o rodapé (full-bleed). O excesso da imagem é cortado
          (object-fit: cover) para não sobrar fundo em nenhum tamanho de tela. */}
      <div
        style={{
          position: "relative",
          flexGrow: 1,
          width: "100%",
        }}
      >
        <img
          src="/img/images/home.png"
          alt={config.get("general.appName")}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "center",
          }}
        />
      </div>
    </>
  );
}