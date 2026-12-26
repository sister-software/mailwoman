{
  pkgs,
  mailwomanModule,
  mailwomanPackage,
}:

pkgs.testers.runNixOSTest {
  name = "mailwoman-parse-only-service";

  nodes.machine =
    { ... }:
    {
      imports = [ mailwomanModule ];

      services.mailwoman = {
        enable = true;
        package = mailwomanPackage;
        profile = "parse-only";
        host = "127.0.0.1";
        port = 9895;
        workers = 1;
      };
    };

  testScript = ''
    machine.wait_for_unit("mailwoman.service")
    machine.wait_for_open_port(9895)

    machine.succeed("curl -fsS http://127.0.0.1:9895/health")
    machine.succeed("curl -fsS http://127.0.0.1:9895/ready")

    parse_out = machine.succeed(
        "curl -fsS -X POST http://127.0.0.1:9895/parse "
        "-H 'content-type: application/json' "
        "-d '{\"address\":\"350 Fifth Ave, New York, NY 10118\"}'"
    )
    assert "350" in parse_out, f"unexpected parse output: {parse_out}"

    geocode_status = machine.succeed(
        "curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:9895/geocode "
        "-H 'content-type: application/json' "
        "-d '{\"address\":\"350 Fifth Ave, New York, NY 10118\"}'"
    ).strip()
    assert geocode_status == "404", f"expected 404 on disabled geocode route, got {geocode_status}"

    # Verify SIGHUP cluster reload keeps the service healthy.
    machine.succeed("systemctl reload mailwoman.service")
    machine.wait_for_open_port(9895)
    machine.succeed("curl -fsS http://127.0.0.1:9895/ready")
  '';
}
