import argparse
import subprocess

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--n", type=int, default=20)
    subprocess.run(
        [
            "docker",
            "compose",
            "-f",
            "docker-compose.dev.yml",
            "exec",
            "-T",
            "api",
            "python",
            "-m",
            "seeds.schema_eval",
            str(parser.parse_args().n),
        ],
        check=True,
    )
