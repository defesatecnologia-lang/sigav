import { Box, VisuallyHidden } from "@mantine/core";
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
      {/* Imagem institucional colada no cabeçalho e no rodapé, com ~210px de
          respiro lateral, ampliada proporcionalmente até preencher a altura
          disponível — sem esticar nem cortar (object-fit: contain: a caixa
          ocupa a área útil inteira, mas a pintura preserva a proporção
          1120×887 da imagem). Em telas largas a altura entre cabeçalho e
          rodapé é quem limita: a imagem encosta em cima/embaixo e as
          margens laterais ficam acima dos 210px; em telas altas/estreitas,
          a largura limita e as margens ficam exatamente no teto abaixo.
          O layout dá à home um Container fluido (ver _app.tsx) para a
          imagem não ficar presa ao max-width padrão de 960px. */}
      <Box
        style={{
          display: "flex",
          alignItems: "stretch",
          flexGrow: 1,
          minHeight: 0,
          // Respiro lateral: até 210px de cada lado no desktop, escalando
          // para baixo em telas menores (11vw ≈ 211px numa tela de 1920px).
          paddingInline: "clamp(16px, 11vw, 210px)",
          // Poucos px até a navbar (o Header suprime o respiro padrão de
          // 40px na home) e até o rodapé, logo abaixo do Container.
          paddingTop: 8,
          paddingBottom: 8,
        }}
      >
        <img
          src="/img/images/home.png"
          alt={config.get("general.appName")}
          style={{
            display: "block",
            width: "100%",
            height: "100%",
            minWidth: 0,
            minHeight: 0,
            objectFit: "contain",
            objectPosition: "center",
          }}
        />
      </Box>
    </>
  );
}
