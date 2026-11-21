#include <stdio.h>
#include <unistd.h>

int main(int argc, char *argv[]) {
    if (argc < 2) return 64;
    if (getpgrp() != getpid() && setpgid(0, 0) != 0) {
        perror("UmbraStream: no se pudo aislar el proceso");
        return 71;
    }
    execv(argv[1], argv + 1);
    perror("UmbraStream: no se pudo ejecutar el proceso");
    return 71;
}
