import { describe, expect, it } from "vitest";
import { getApiErrorMessage, getApiErrorField } from "./error.util";

const errorWithData = (data: unknown) => ({ response: { data } }) as never;

describe("getApiErrorMessage", () => {
  it("mantém mensagens simples da API", () => {
    expect(
      getApiErrorMessage(errorWithData({ message: "E-mail ou senha incorretos" })),
    ).toBe("E-mail ou senha incorretos");
  });

  it("não devolve o objeto bruto do BadRequestException em produção", () => {
    const data = {
      statusCode: 400,
      message: [],
      error: {
        statusCode: 400,
        message: "Bad Request Exception",
        error: "Bad Request",
      },
    };
    expect(getApiErrorMessage(errorWithData(data))).toBe(
      "Bad Request Exception",
    );
  });

  it("extrai mensagens de erros de validação estruturados", () => {
    const data = {
      statusCode: 400,
      message: [
        {
          property: "email",
          constraints: { isEmail: "E-mail inválido" },
        },
      ],
    };
    expect(getApiErrorMessage(errorWithData(data))).toBe("E-mail inválido");
  });

  it("retorna undefined quando não há mensagem utilizável", () => {
    expect(getApiErrorMessage(errorWithData({ statusCode: 400 }))).toBeUndefined();
  });
});

describe("getApiErrorField", () => {
  it("lê o campo explícito da resposta", () => {
    expect(getApiErrorField(errorWithData({ field: "email" }))).toBe("email");
  });

  it("lê o property de um erro de validação", () => {
    expect(
      getApiErrorField(
        errorWithData({ message: [{ property: "username", constraints: {} }] }),
      ),
    ).toBe("username");
  });

  it("retorna undefined para resposta genérica", () => {
    expect(getApiErrorField(errorWithData({ error: "Bad Request" }))).toBeUndefined();
  });
});
